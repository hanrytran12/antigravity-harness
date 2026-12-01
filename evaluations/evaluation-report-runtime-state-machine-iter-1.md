# Evaluation Report

## Metadata
- Evaluated at: 2026-12-01T19:25:00+07:00
- Feature ID: `runtime-state-machine`
- Feature Name: Runtime State Machine
- Loop iteration: 1
- Evaluated by: evaluator

## Verification Results (Independent)
- `npm run check` (`tsc --noEmit`): **PASS** (exit code `0`)
- `npm run build` (`tsc`): **PASS** (exit code `0`)
- `npm test` (`npm run build && node --test "dist/tests/**/*.test.js"`): **PASS** (exit code `0`; `tests 7 | suites 2 | pass 7 | fail 0`)
- `bash init.sh`: **PASS** (exit code `0`; `Passed: 27 | Failed: 0 | Skipped: 0`)
- `bash tools/audit-harness.sh .`: **PASS** (exit code `0`; `Passed: 35 | Failed: 0`)
- `bash tools/test-init.sh`: **PASS** (exit code `0`; `Passed: 16 | Failed: 0`)
- `bash tools/test-audit-harness.sh`: **PASS** (exit code `0`; `Passed: 17 | Failed: 0`)
- `node dist/src/cli/index.js verify --json`: **PASS** (exit code `0`; `valid: true, issues: [], featureCounts: { pending: 9, pending-review: 1, failed: 0, pass: 3 }` — differs from `evaluation-request.md` L33 claim of `pending: 10, pass: 3`)
- `node dist/src/cli/index.js status --json` & `--help`: **PASS** (exit code `0`)
- Static hygiene & conventions: **PASS** — 46 non-`dist`/`node_modules` files checked; `0` CRLF files; all 13 TS files `< 200` lines (max `191` in `src/runtime/state-machine.ts`, `189` in `src/shared/workspace-lock.ts`), `kebab-case`, strict TS, named exports only, `0` `any`, zero runtime deps, clean layer imports (`shared` -> `domain` -> `runtime` -> `cli`).
- Independent adversarial edge-case probes (8 probes against compiled `dist/` in isolated temp dirs): **FAIL** — exposed 4 blocking defects in state-machine invariants, workspace locking, schema upgrade, and test coverage (detailed below).

## Evidence Quality
- Evidence in `feature_list.json` & `evaluation-request.md`: **PARTIAL / INACCURATE** (specific paths and commands cited, but two claims failed independent reproduction)
- Files referenced: All 13 TS files, config files, `plans/runtime-state-machine.md`, `.gitignore`, and `tools/audit-harness.sh` exist and match line counts.
- Discrepancies found:
  1. `evaluation-request.md` L33 reported `node dist/src/cli/index.js verify --json` as `pending: 10, pass: 3` (stale pre-submission output; actual submitted repo state is `pending: 9, pending-review: 1, pass: 3`).
  2. `evaluation-request.md` L22 claimed safe recovery of `dead-PID / TTL-expired / corrupt stale locks`, yet corrupt lock recovery has zero unit tests and Probe 4 demonstrated that freshly created 0-byte locks are immediately unlinked as corrupt.

## Rubric Scores (1-5)
| Criterion | Score | Notes |
|-----------|-------|-------|
| 1. Build & Compile | 4 | `check`, `build`, `test` pass (`0`); strict TS, named exports, zero `any`, zero runtime deps, `< 200` lines, LF. |
| 2. Harness Completeness | 3 | All 6 subsystems pass (`35/0`) and layers are clean, but runtime phase/role guards and workspace locking have concrete gaps. |
| 3. Documentation Quality | 4 | Plans (`36`/`72` lines) and `evaluation-request.md` (`41` lines) are concise; minor stale `verify --json` count and untested corrupt-lock claim. |
| 4. State Management | 2 | **Blocking**: `transitionPhase("awaiting_review")` breaks `verify()` invariant; Maker can enter `under_review` and wedge `pending-review`; `saveFeatureCatalog` drops `"2.0.0"` upgrade when `schemaVersion` already exists; `status()`/`verify()`/`resume()` ignore injected clock/pidChecker. |
| 5. Verification Mechanisms | 2 | **Blocking**: Shell suites pass, but Feature 1 unit suite has only 7 tests and misses AC #4 ("cover all state/phase transitions and locking") — no full transition matrix, no corrupt-lock test, no failed atomic write test, no `verify()` failure tests. |
| 6. Scope Control | 5 | Strictly scoped to `runtime-state-machine` (plus planned `tools/audit-harness.sh` exemption for `feature_list.json`); prior features untouched; no self-approval. |
| 7. Session Lifecycle | 4 | Clean pre-review workspace with zero leaked lock/temp files; post-PASS handoff appropriately deferred. |
| 8. Maker-Checker Loop Effectiveness | 4 | Proper `invoke_subagent` delegation and `loop-state.md` logging, though runtime transition code itself still allows Maker to enter `under_review`. |
| 9. Evidence Quality | 3 | **Auto-FAIL (< 4)**: Specific paths/commands provided, but stale `verify --json` counts (`pending: 10` vs `9` + `pending-review: 1`) and unverified corrupt-lock recovery claim did not match independent checks. |
| **Overall Average** | **3.44** | **FAIL — Pass Gate missed (Avg 3.44 < 4.0, Criteria 4 & 5 < 3, Evidence 3 < 4).** |

## Clean-State Checklist Review
- **Verified**: Build/TypeScript strictness/conventions, layer boundaries, shell scripts (`init.sh`, `audit-harness.sh`, `test-init.sh`, `test-audit-harness.sh`), zero leaked temp/lock files, zero secrets tracked.
- **Failed / Pending**: Runtime state integrity under Maker transitions, workspace lock concurrency safety, unit test coverage of Feature 1 ACs, and fresh post-update evidence output.

## Verdict
- **FAIL**

## Issues Found
### Blocking Issues
1. **State-machine invariant break & Maker role boundary hole** (`src/runtime/state-machine.ts` L110-139, `src/domain/transitions.ts` L52-89):
   - Probe 1: Running legal Maker sequence `start f1 -> transition implementing -> transition self_verifying -> transition checkpointed -> transition awaiting_review` exits `0`, leaving `activeRun.phase = "awaiting_review"` while `feature.status` stays `"pending"`. Subsequent `verify` immediately fails (`ERR_STATE_INCONSISTENT`) and `submit` fails (`ERR_ILLEGAL_TRANSITION`). `awaiting_review` must not be enterable via generic Maker `transitionPhase` without updating `feature_list.json` (reject direct Maker transition to `awaiting_review` and direct callers to `submitForReview`).
   - Probe 2: `EVALUATOR_ONLY_TARGET_PHASES` omits `"under_review"` and does not stop `maker` from transitioning out of evaluator-owned review phases (`awaiting_review`, `under_review`). After `submit`, `harness transition under_review` (maker role) exits `0`, and `transition recovering -> transition implementing` exits `0`, permanently wedging `feature.status = "pending-review"` (`submit` fails with `ERR_ILLEGAL_TRANSITION`). Likewise, `maker` can transition `escalated -> idle`, clearing `activeRun` while leaving `pending-review` orphaned.
2. **Workspace lock TOCTOU race on `openSync("wx")` + empty/corrupt lock handling** (`src/shared/workspace-lock.ts` L47-55, L96-119, L159-171):
   - Probe 4: `acquireWorkspaceLock` creates a 0-byte `.harness/lock.json` via `openSync("wx")` before writing JSON. If a second caller reads during that window (or hits `ENOENT` right as a holder unlocks), `inspectWorkspaceLock` catches any error and immediately returns `{ stale: true, corrupt: true, reason: "corrupt_lock_json" }`. `acquireWorkspaceLock` then immediately unlinks the live lock (`removeStaleLockIfUnchanged(lockPath, null)`) with zero grace period and acquires a second simultaneous lock.
3. **Schema upgrade overwrite & injected clock/pidChecker mismatch** (`src/runtime/state-store.ts` L50-56, `src/runtime/state-machine.ts` L78, L83, L187):
   - Probe 3: `saveFeatureCatalog` constructs `{ schemaVersion: SCHEMA_VERSION, ...catalog }`; when `catalog` already carries `schemaVersion: "1.0.0"` (or `undefined`), the spread overwrites `"2.0.0"` back to `"1.0.0"`.
   - Probe 5: `RuntimeController.status()`, `verify()`, and `resume()` invoke `verifyStateIntegrity(this.repoRoot)` without passing `this.now` and `this.lockOptions.pidChecker`, causing `status().lock.stale = true (ttl_expired)` to contradict `status().verification.valid = true`.
4. **Thin unit test coverage vs Feature 1 AC #4 & stale/unverified submission evidence** (`tests/state-machine.test.ts`, `tests/workspace-lock.test.ts`, `evaluation-request.md` L22 & L33):
   - AC #4 requires automated unit tests covering all state/phase transitions and locking; current 7 tests cover only 4/14 phases and omit corrupt-lock recovery (despite claiming it), failed atomic write preservation/cleanup, `failed -> pending-review` retries, `checkpointed` submission, `ERR_FEATURE_NOT_FOUND`/`ERR_FEATURE_NOT_ELIGIBLE`/`ERR_NO_ACTIVE_RUN`, and `verify()` failure cases.
   - `evaluation-request.md` L33 cited stale `verify --json` counts (`pending: 10, pass: 3` instead of `pending: 9, pending-review: 1, pass: 3`).

### Non-Blocking Observations
1. `src/runtime/state-verifier.ts` L88: `fs.existsSync(path.join(repoRoot, f.evidencePath))` accepts directories (`"."`) and `..` traversal paths (Probe 8); adding `isFile()` and rejecting leading `/`, `\`, and `..` keeps `verify` at parity with `tools/audit-harness.sh` L73 before Feature 2 adds full symlink containment.
2. `src/cli/index.ts` L77-111: `isDirectExecution()` uses `endsWith(path.join("cli", "index.js"))` (fragile under npm `bin` symlinks; compare `fileURLToPath(import.meta.url)` against `fs.realpathSync(entry)` with fallback), extra positional args are silently ignored instead of returning `ERR_CLI_USAGE`, and `parsed.json` is unused.
3. `src/runtime/state-store.ts` L76-123: Validate optional `dependencies` is `string[]` (preventing uncaught `TypeError` in `assertDependenciesSatisfied`) and validate `iteration >= 1` (integer) + `ownerRole` in `isValidRuntimeState`.
4. Line-count headroom: `src/runtime/state-machine.ts` (`191` lines) and `src/shared/workspace-lock.ts` (`189` lines) are close to the 200-line cap; extract helpers cleanly if fixes push them near 200 lines.

## Recommendations for Generator
1. Tighten phase/role guards in `src/domain/transitions.ts` and `src/runtime/state-machine.ts`: add `"under_review"` (and `"retrying"` if evaluator-driven) to protected target phases for `maker`, block `maker` from transitioning directly into `"awaiting_review"` via `transitionPhase` (require `submitForReview`) or transitioning out of evaluator-owned review phases (`awaiting_review`/`under_review`) or `escalated -> idle`, and ensure no public controller/CLI transition can leave `verify()` failing.
2. Fix `src/shared/workspace-lock.ts`: treat `ENOENT` in `inspectWorkspaceLock` as `{ present: false, ... }` (not corrupt), and require a corrupt/empty lock file's `mtimeMs` age to exceed a configurable grace window (e.g., `corruptGraceMs`, default `2000`ms) before classifying it as stale/recoverable (preventing theft of a freshly created 0-byte lock).
3. Fix `saveFeatureCatalog` (`{ ...catalog, schemaVersion: SCHEMA_VERSION }` or destructuring `schemaVersion` first to preserve key order) and forward `this.now` and `this.lockOptions.pidChecker` into `verifyStateIntegrity`.
4. Expand `tests/` to cover the full 14-phase and 4-status transition matrices, Maker role-boundary rejections, corrupt lock recovery (both within grace window -> `ERR_LOCK_HELD` and past grace window -> recovered), failed atomic write preserving prior state with zero `.tmp-*` leaks, schema upgrade from `"1.0.0"` to `"2.0.0"`, `verify()` failure detection, and CLI error cases — keeping every file `< 200` lines and LF.
5. Re-run all checks (`npm run check`, `npm run build`, `npm test`, `node dist/src/cli/index.js verify --json` AFTER updating `feature_list.json`, `bash init.sh`, `bash tools/audit-harness.sh .`, `bash tools/test-init.sh`, `bash tools/test-audit-harness.sh`), update `evaluation-request.md` with exact post-update outputs, and resubmit Iteration 2 via `invoke_subagent`.

## Next Action
- Feature `runtime-state-machine` is **FAIL** (Iteration 1). Generator must resolve all 4 blocking issues, re-verify, and submit Iteration 2 via `invoke_subagent`.
