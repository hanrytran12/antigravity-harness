# Evaluation Report

## Metadata
- Evaluated at: 2026-12-01T19:55:07+07:00
- Feature ID: `quality-gate-enforcement`
- Feature Name: Trustworthy Quality Gate
- Loop iteration: 1
- Evaluated by: evaluator

## Verification Results (Independent)
- `npm run check` (`tsc --noEmit`): **PASS** (exit code `0`)
- `npm run build` (`tsc`): **PASS** (exit code `0`)
- `npm test` (`npm run build && node --test "dist/tests/**/*.test.js"`): **PASS** (exit code `0`; `tests 16 | suites 5 | pass 16 | fail 0`)
- `node dist/src/cli/index.js verify --json`: **PASS** (exit code `0`; `valid: true, issues: [], activeFeatureId: null, activePhase: "idle", featureCounts: { pending: 8, pending-review: 1, failed: 0, pass: 4 }`)
- `node dist/src/cli/index.js snapshot --json`: **PASS** (exit code `0`; `snapshotHash: "sha256:029ab3977f395c7fecce3910e4d48cfbdcad8bcb456a1b2a337123befff87a87"`, `fileCount: 44`)
- `bash init.sh`: **PASS** (exit code `0`; `Passed: 27 | Failed: 0 | Skipped: 0`)
- `bash tools/audit-harness.sh .`: **PASS** (exit code `0`; `Passed: 35 | Failed: 0`)
- `bash tools/test-init.sh`: **PASS** (exit code `0`; `Passed: 16 | Failed: 0`)
- `bash tools/test-audit-harness.sh`: **PASS** (exit code `0`; `Passed: 17 | Failed: 0`)
- Static hygiene & conventions: **PASS** — 58 workspace files checked; `0` CRLF files; all 22 TS files `< 200` lines (max `188` in `src/runtime/state-machine.ts`, `183` in `src/runtime/quality-gate.ts`), `kebab-case`, strict TS, named exports only, `0` `any`, clean layer boundaries (`src/domain/` has `0` `node:` imports).
- Independent adversarial security & lifecycle probes (9 probes against compiled `dist/` in isolated temp dirs): **FAIL** — Probes 1–7 exposed 5 blocking defects in retry iteration advancement, symlink containment, quality-gate/verifier bypasses, snapshot hash integrity, and test coverage (Probe 9 confirmed standard gate rejections work as coded).

## Evidence Quality
- Assessment: **SPECIFIC**
- Concrete file paths, line counts, exact snapshot hash (`sha256:029ab3977f395c7fecce3910e4d48cfbdcad8bcb456a1b2a337123befff87a87`, 44 files), and command outputs in `evaluation-request.md` and `feature_list.json` were all independently reproduced.
- Caveat: `feature_list.json`/`evaluation-request.md` omit individual test names, and two new test titles (`tests/quality-gate.test.ts` L60, `tests/quality-gate-security.test.ts` L55) claim assertions (`vague evidence`, `featureId` mismatch, `malformed records`) absent from the test bodies (scored under Criterion 5).

## Rubric Scores (1-5)
| Criterion | Score | Notes |
|-----------|-------|-------|
| 1. Build & Compile | 4 | `check`, `build`, `test` exit `0`; strict TS, named exports, `0` `any`, `< 200` lines, LF, clean layer separation. |
| 2. Harness Completeness | 2 | **Blocking**: 6-subsystem audit passes (`35/0`), but runtime retry loop after `FAIL` breaks on Iteration 2+, and containment/gate enforcement has proven bypasses. |
| 3. Documentation Quality | 4 | `plans/quality-gate-enforcement.md` (26 lines) is concise with an honest Trust Boundary Note; minor planned-files omission (`gate-applier.ts`, `quality-gate-security.test.ts`). |
| 4. State Management | 3 | State files valid and synchronized; deducted for un-incremented retry iteration, untrimmed paths persisted by `gate-applier.ts`, and `verify()` missing `evidencePath` vs `reportPath` / blank-record checks. |
| 5. Verification Mechanisms | 2 | **Blocking**: Shell suites pass, but Feature 2 adds only 5 tests, two test titles advertise unimplemented assertions (`vague evidence`, `featureId` mismatch, `malformed records`), and key enforcement/retry paths are untested. |
| 6. Scope Control | 5 | Strictly scoped to `quality-gate-enforcement` (plus two minimal defensive guards in `transitions.ts` & `workspace-lock.ts`); zero unauthorized `pass` edits. |
| 7. Session Lifecycle | 4 | Clean pre-review workspace with zero leaked lock/temp files; post-PASS handoff appropriately deferred. |
| 8. Maker-Checker Loop Effectiveness | 4 | Proper `pending-review` submission, `loop-state.md` logging, and fresh-context `invoke_subagent` delegation; self-verification missed major runtime defects. |
| 9. Evidence Quality | 4 | `SPECIFIC` — all cited files, line counts, snapshot hash, and command results reproduced independently (record individual test names in Iter 2). |
| **Overall Average** | **3.56** | **FAIL — Pass Gate missed (Avg 3.56 < 4.0; Criteria 2 & 5 < 3).** |

## Clean-State Checklist Review
- **Verified**: Build/TypeScript strictness/conventions, layer boundaries, shell verification scripts (`init.sh`, `audit-harness.sh`, `test-init.sh`, `test-audit-harness.sh`), zero leaked temp/lock files, zero secrets tracked.
- **Failed / Pending**: Multi-iteration retry lifecycle, symlink containment at `evaluations/` root & write path, quality-gate/verifier bypasses, snapshot hash canonicalization, and full regression test coverage.

## Verdict
- **FAIL**

## Issues Found
### Blocking Issues
1. **Broken multi-iteration retry loop after Evaluator `FAIL`** (`src/runtime/gate-applier.ts` L90-107, `src/runtime/state-machine.ts` L136-162, `src/runtime/run-helpers.ts`):
   - **Probe 3**: After `applyQualityGate()` handles a `FAIL` record (`finalPhase: "retrying"`, `feature.status: "failed"`), `activeRun.iteration` stays `1` and `activeRun.iterationId` stays `"feat-a-iter-1"`. When Maker transitions `retrying -> implementing -> self_verifying` and calls `submitForReview()`, `sub2.iteration` is still `1`, `sub2.iterationId` is still `"feat-a-iter-1"`, and `feature.loopIterations` remains `1`.
   - Submitting Iteration 2's valid PASS record (`iteration: 2, iterationId: "feat-a-iter-2"`) fails with `ERR_QUALITY_GATE_FAILED: Evaluation record identity mismatch: iteration (2 != 1), iterationId (feat-a-iter-2 != feat-a-iter-1)`, while overwriting iter-1 is blocked by `wx` (`EEXIST`), and `active.iteration >= active.retryBudgets.maxIterations` can never trigger `"escalated"`.
2. **Path & symlink containment bypasses** (`src/shared/path-guard.ts` L6, L24-30; `src/runtime/quality-gate.ts` L31-48; `src/runtime/gate-applier.ts` L67-68, L102-103):
   - **Probe 1 (`evaluations/` root symlink escape)**: `resolveContainedEvaluationFile()` resolves `evalRootReal = fs.realpathSync(evalRoot)` without checking that `evaluations/` itself is not a symlink/junction escaping `fs.realpathSync(repoRoot)`. Replacing `evaluations/` with a junction to an external temp directory allowed `resolveContainedEvaluationFile(dir, "evaluations/forged.md")` to succeed and return a path outside `repoRoot`.
   - **Probe 2 (Write-side symlink escape)**: `writeEvaluationRecordExclusive()` calls `ensureDirSync(path.dirname(fullPath))` and `fs.openSync(fullPath, "wx")` without checking `evaluations/` or parent segments for symlinks; passing `"evaluations/escape-link/evil.json"` (where `escape-link` is a junction outside `repoRoot`) created `evil.json` outside the repository.
   - **Probe 7 (Whitespace-padded paths persisted)**: `assertSafeRelativePath()` silently trims whitespace instead of rejecting it (and `gate-applier.ts` writes raw untrimmed paths), persisting `"  evaluations/evaluation-report-feat-a-iter-1.md  "` and `"  evaluations/evaluation-record-feat-a-iter-1.json  "` into `feature_list.json` (which breaks shell audit checks).
3. **Quality-gate & `verify()` enforcement bypasses** (`src/runtime/state-verifier.ts` L90-135, `src/runtime/quality-gate.ts` L166-172):
   - **Probe 5b (`evidencePath` vs `record.reportPath` mismatch)**: `verifyBoundEvaluationRecord()` never checks `outcome.record.reportPath === f.evidencePath`. Pointing `feature.evidencePath` to an unrelated report while keeping a valid bound record passed `verify()` (`valid: true`).
   - **Probe 5a (Silent skip of bound-record check)**: On a passed feature carrying v2 runtime fields (`lastRunId`/`snapshotHash`) or a blank/non-string `evaluationRecordPath` (`"   "`, `""`, `null`), `if (typeof f.evaluationRecordPath === "string" && f.evaluationRecordPath.trim())` skips bound-record verification and returns `valid: true`, allowing manual `status: "pass"` + `verifiedBy: "evaluator"` on v2 features to evade `verify()`.
   - **Probe 6 (Zero mandatory commands authorize PASS)**: `collectRejectionReasons()` allows `PASS` when `commands` contains only non-mandatory entries — even `[{ command: "echo optional", exitCode: 1, status: "FAIL", mandatory: false, summary: "failed" }]` returned `authorized: true, verdict: "PASS"`. Require at least one passing `mandatory: true` command.
4. **Snapshot hash integrity flaws** (`src/shared/snapshot-hash.ts` L39-59, L80-83):
   - **Probe 4a (Hash framing collision)**: `FILE:${rel}\0` + raw bytes + `\0` lacks byte-length framing; `{ "a.txt": "x\0FILE:b.txt\0y" }` and `{ "a.txt": "x", "b.txt": "y" }` produce the identical hash (`sha256:3d2e0be9e8247a210f892c5dc2236c771a4584504e81d782f3d4d8aee618daf0`). Include exact byte length (`FILE:${rel}\0${buf.length}\0`).
   - **Probe 4b (Nested source dirs silently excluded)**: `EXCLUDED_DIRS.has(entry.name)` excludes `build`/`dist`/`coverage`/`evaluations` at any depth, so edits to `src/build/helper.ts` produced `fileCount: 0` and never invalidated stale snapshots. Restrict `dist`/`build`/`coverage`/`evaluations`/`.harness` exclusions to repo root (`!relDir`).
   - **Probe 4c (`explicitFiles` path traversal)**: `computeSourceSnapshot(dir, ["../outside.txt"])` hashed files outside `repoRoot`; validate containment of `explicitFiles` inside `repoRoot`.
5. **Misleading test titles & missing regression coverage** (`tests/quality-gate.test.ts` L60-128, `tests/quality-gate-security.test.ts` L55-140):
   - `tests/quality-gate.test.ts` L60 claims to test `"vague evidence"` but never tests `evidenceQuality: "VAGUE"`.
   - `tests/quality-gate-security.test.ts` L55 claims to test `"mismatched runId/featureId, and malformed records"` but never tests `featureId` mismatch or malformed JSON/schema records.
   - Missing regression tests for: Iteration 2 retry PASS & `maxIterations` escalation, rubric threshold failures (`avg < 4.0`, `min < 3`, `evidenceQuality < 4`), `issues.blocking`, empty/zero-mandatory/failing mandatory commands, missing record/report files, `evaluations/` root & write symlink escapes, and `verify()` rejecting `evidencePath !== record.reportPath` & v2 manual `pass` without `evaluationRecordPath`.

### Non-Blocking Observations
1. `src/shared/path-guard.ts`: Explicitly reject NUL bytes (`\0`) and leading/trailing whitespace (`relPath !== relPath.trim()`) with `ERR_PATH_CONTAINMENT`.
2. `src/domain/evaluation-schema.ts`: Validate optional `gitHead` (`string | null | undefined`) and check `Number.isFinite(Date.parse(evaluatedAt))`.
3. `plans/quality-gate-enforcement.md`: List `src/runtime/gate-applier.ts` and `tests/quality-gate-security.test.ts` under `Planned Files`; consider also adding `writeEvaluationReportExclusive` (`wx`) so both records and `.md` reports share exclusive contained write protection (Plan AC #6).
4. Keep an eye on the 200-line ceiling (`state-machine.ts` is 188 lines, `quality-gate.ts` is 183 lines); decompose helpers cleanly before exceeding 200 lines.

## Recommendations for Generator
1. Increment `iteration` and update `iterationId` (`${featureId}-iter-${nextIteration}`) cleanly when starting the next retry cycle (either on entering `retrying` or when transitioning out of `retrying` into `planning`/`implementing`), and add an end-to-end test covering `FAIL (iter 1) -> retrying -> submit (iter 2) -> PASS` plus `FAIL` reaching `maxIterations -> escalated`.
2. Harden `src/shared/path-guard.ts` and `src/runtime/quality-gate.ts`: verify `repoRootReal` -> `evalRoot` is not a symlink/junction escaping `repoRootReal`; add a contained directory/write guard used by `writeEvaluationRecordExclusive` (and optionally a report writer) so no symlink along `evaluations/` can escape on write; reject untrimmed whitespace and NUL bytes with `ERR_PATH_CONTAINMENT`, and persist canonical relative paths in `gate-applier.ts`.
3. Close verifier & gate gaps: require `outcome.record.reportPath === f.evidencePath` in `verifyBoundEvaluationRecord`; reject any passed feature with non-undefined invalid/blank `evaluationRecordPath` or v2 runtime metadata (`lastRunId`/`snapshotHash`) lacking a valid `evaluationRecordPath`; require at least one passing `mandatory: true` command for `PASS` in `collectRejectionReasons()`.
4. Fix `src/shared/snapshot-hash.ts`: add byte-length prefix framing (`FILE:${rel}\0${buf.length}\0`), scope `build`/`dist`/`coverage`/`evaluations`/`.harness` exclusions to root level only (`!relDir`), and enforce `repoRoot` containment on `explicitFiles`.
5. Expand `tests/quality-gate.test.ts` and `tests/quality-gate-security.test.ts` (keeping all files `< 200` lines, LF) so every test title matches its assertions and every blocking/rejection/retry path above is covered; re-run all verification commands post-update (including fresh `snapshot --json` and `verify --json`), list exact test names in `evaluation-request.md` / `feature_list.json`, and resubmit Iteration 2 via `invoke_subagent`.

## Next Action
- Feature `quality-gate-enforcement` is **FAIL** (Iteration 1). Generator must fix all 5 blocking issues, re-verify, and submit Iteration 2 via `invoke_subagent`.
