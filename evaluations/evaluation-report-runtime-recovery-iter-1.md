# Evaluation Report

## Metadata
- Evaluated at: `2026-12-01T14:04:12.729Z` (`2026-12-01T21:04:12+07:00`)
- Feature ID: `runtime-recovery`
- Feature Name: Retry, Recovery & Resume
- Run ID: `run-20261201134947-f5af850d`
- Loop iteration: `1` (`iterationId`: `runtime-recovery-iter-1`)
- Source Snapshot Hash: `sha256:00b325e20866c03bf2d5b6473050bf3cbdd46566683d36654053c8e083f577fd` (`58` files; `gitHead`: `2a305e97208a02bab3c1bf1ee65eb294cf1c2616`)
- Machine-Readable Record: `evaluations/evaluation-record-runtime-recovery-iter-1.json`
- Evaluated by: `evaluator`

## Verification Results (Independent)
- `npm run check` (`tsc --noEmit`): **PASS** (exit code `0`)
- `npm run build` (`tsc`): **PASS** (exit code `0`)
- `npm test` (`npm run build && node --test "dist/tests/**/*.test.js"`): **PASS** (exit code `0`; `tests 31 | suites 10 | pass 31 | fail 0`)
- `node dist/src/cli/index.js verify --json`: **PASS** (exit code `0`; `valid: true, issues: [], activeFeatureId: "runtime-recovery", activePhase: "awaiting_review", featureCounts: { pending: 6, "pending-review": 1, failed: 0, pass: 6 }`)
- `node dist/src/cli/index.js snapshot --json`: **PASS** (exit code `0`; `snapshotHash: "sha256:00b325e20866c03bf2d5b6473050bf3cbdd46566683d36654053c8e083f577fd"`, `fileCount: 58`, `gitHead: "2a305e97208a02bab3c1bf1ee65eb294cf1c2616"`)
- `node dist/src/cli/index.js recover --json`: **PASS** (exit code `0`; `action: "invoke_checker", expectedRecordPath: "evaluations/evaluation-record-runtime-recovery-iter-1.json", recoveredStaleLock: false`)
- `bash init.sh`: **PASS** (exit code `0`; `Passed: 27 | Failed: 0 | Skipped: 0`)
- `bash tools/audit-harness.sh .`: **PASS** (exit code `0`; `Passed: 35 | Failed: 0`)
- `bash tools/test-init.sh`: **PASS** (exit code `0`; `Passed: 16 | Failed: 0`)
- `bash tools/test-audit-harness.sh`: **PASS** (exit code `0`; `Passed: 17 | Failed: 0`)
- Static hygiene & layer review: **PASS** — `61` scanned files (`0` CRLF); `34` TS files all `< 200` lines (`types.ts` `138`, `gate-applier.ts` `147`, `recovery-resume.ts` `128`, `recovery-coordinator.ts` `170`, `review-orchestrator.ts` `86`, `cli/commands.ts` `105`, `cli/index.ts` `109`, `runtime-recovery.test.ts` `143`, `review-orchestrator.test.ts` `102`; max `189` in `quality-gate.ts`); strict TS, named exports only, `0` `any`, `kebab-case`, zero circular imports, and only `runtime-recovery` modified in `feature_list.json`.
- Independent adversarial probes (10 isolated `os.tmpdir()` scenarios): **FAIL (5 blocking defects found)**
  - **Probe 1 (Torn PASS write — DEFECT)**: Crash after `saveFeatureCatalog` sets `feature.status="pass"` and before `saveRuntimeState` clears `activeRun` causes `recoverAndResume()` to call `applyQualityGateVerdict()`, throwing `ERR_ILLEGAL_TRANSITION` (`pass -> pass`) and trapping `activeRun` in `phase: "recovering"` (`action: "artifact_invalid"`). Worse, `verify()` still returns `valid: true` despite non-null `activeRun` for a passed feature, permanently wedging new starts (`ERR_CONCURRENT_FEATURE`).
  - **Probe 2 (Torn FAIL write — DEFECT)**: Crash after `saveFeatureCatalog` sets `feature.status="failed"` and before `saveRuntimeState` transitions `activeRun` causes `recoverAndResume()` to fail with `ERR_ILLEGAL_TRANSITION` (`failed -> failed`) and trap `activeRun` in `phase: "recovering"`.
  - **Probe 3 (Torn submit write — DEFECT)**: Crash after `saveFeatureCatalog` sets `feature.status="pending-review"` while `runtime-state.json` stays `checkpointed` makes `recoverAndResume()` return `complete_submission`, after which `submitForReview()` throws `ERR_ILLEGAL_TRANSITION` (`pending-review -> pending-review`).
  - **Probe 4 (Repeat `recoverAndResume()` after `artifact_invalid` — DEFECT)**: 1st recover on stale record returns `artifact_invalid` (`ERR_SNAPSHOT_STALE`) and moves phase to `recovering`. Immediate 2nd recover falls through to `recovery-resume.ts` L92 and returns `action: "continue_phase"`, `errorCode: null`, CLI **`exitCode: 0` / `ok: true`**, silently masking the unresolved error. Also, `recovering` is absent from `MAKER_LOCKED_SOURCES`, letting Maker leave `recovering -> implementing` while `feature.status` stays `pending-review`.
  - **Probe 5 (Post-Checker FAIL recovery)**: 1st recover applies FAIL -> `retrying` (`post_gate` checkpoint); 2nd recover returns `start_next_iteration`, `duplicateVerdictPrevented: true`, `retryHistory.length: 1`. (Works, but untested in suite.)
  - **Probe 6 (Stale lock & `pre_submit` checkpoint — DEFECT)**: Stale lock recovers (`recoveredStaleLock: true`), **but** `submitForReview()` never persists a `pre_submit` checkpoint (`sub.checkpoints` is `undefined` in both Probe 6 and live `.harness/runtime-state.json`, violating Plan AC #3).
  - **Probe 7 (Symlinks & path containment — DEFECT)**: Dangling symlink at record path returns `artifact_invalid` (`ERR_PATH_CONTAINMENT`). **However**, replacing `evaluations/` itself with a symlink to an empty outside directory makes `recoverAndResume()` return `action: "invoke_checker"`, `errorCode: null` (exit `0`), and a tampered `active.featureId: "../escape"` calls `lstatSync` outside `evaluations/` and returns `expectedRecordPath: "evaluations/evaluation-record-../escape-iter-1.json"`.
  - **Probe 8 (Retry budget configurability & validation — DEFECT)**: `maxSelfVerifyRetries` (`3`) and `maxInfraRetries` (`2`) are hardcoded in `src/runtime/run-helpers.ts` L82–83 with no API/CLI configuration option (violating Plan AC #1), and `startFeature("feat-a", 0)` accepts invalid `maxIterations: 0` without integer `>= 1` validation.
  - **Probe 9 (Orchestrator paths)**: `FAIL` verdict -> `failed_retrying`, `missing_output` recovers on attempt 2. Note: `maxInfraRetries: 1` escalates after 1 attempt (`0` retries), contradicting `review-orchestrator.ts` L33–35 (`maxInfraRetries + 1`).
  - **Probe 10 (Corrupt optional arrays)**: `loadRuntimeState()` accepts non-array `checkpoints`/`appliedVerdictKeys` (string `"not-an-array"` silently spreads into characters in `recordCheckpoint()`).

## Evidence Quality
- Assessment: **SPECIFIC**
- File paths, exact line counts (`28`, `138`, `147`, `128`, `170`, `86`, `105`, `109`, `143`, `102`), exact `snapshotHash` (`58` files), all 7 new test names, and all verification command outputs were independently reproduced verbatim. Minor deduction: `evaluation-request.md` L17 highlights `lstatSync` dangling-symlink detection without any test exercising symlinks.

## Rubric Scores (1-5)
| Criterion | Score | Notes |
|-----------|-------|-------|
| 1. Build & Compile | 5 | `check`, `build`, `test` (`31/31` across 10 suites) exit `0`; strict TS, named exports, `0` `any`, all 34 TS files `< 200` lines (max `189`), `0` CRLF. |
| 2. Harness Completeness | 3 | Clean CLI decomposition (`commands.ts`/`index.ts`) and 6 subsystems intact, but missing `pre_submit` checkpoint, unconfigurable/unvalidated budgets, and `recovery-resume.ts` symlink/path-containment gaps break Plan ACs #1, #3, #4. |
| 3. Documentation Quality | 4 | `plans/runtime-recovery.md` (28 lines) and `evaluation-request.md` (38 lines) are crisp and accurate on files/commands, though implementation drifts from Plan ACs #1/#3/#4/#7. |
| 4. State Management | 2 | **Deficient**: Torn PASS/FAIL/submit writes between `feature_list.json` and `.harness/runtime-state.json` fail recovery with `ERR_ILLEGAL_TRANSITION` and wedge state (`verify()` still reports `valid: true` on torn PASS); repeat `recoverAndResume()` after `artifact_invalid` silently exits `0` (`continue_phase`); `recovering` allows Maker exit while `pending-review`. |
| 5. Verification Mechanisms | 2 | **Deficient**: Shell/unit suites pass, but 7 new tests omit torn writes, post-FAIL recovery / `appliedVerdictKeys` / duplicate-verdict rejection, stale-lock `recoverAndResume()`, repeat `artifact_invalid`, dangling/escaping/`evaluations/` symlinks, budget configurability, `pre_submit` checkpoint, and orchestrator `FAIL`/`ok:false`/`missing_output`/`escalated` paths. |
| 6. Scope Control | 5 | Strictly scoped to `runtime-recovery` and planned CLI decomposition; zero unauthorized `pass` mutations. |
| 7. Session Lifecycle | 4 | Clean V2 `start -> transition -> submit -> invoke_subagent` lifecycle; post-PASS handoff properly deferred. |
| 8. Maker-Checker Loop Effectiveness | 5 | Unbiased handoff packet bound to `runId`, `iterationId`, and live `snapshotHash`; independent Evaluator spawned via `invoke_subagent`. |
| 9. Evidence Quality | 4 | `SPECIFIC` — paths, line counts, test names, `snapshotHash`, and command outputs independently reproduced (minor: unverified dangling-symlink claim in `evaluation-request.md` L17). |
| **Overall Average** | **3.78** | **FAIL — Pass Gate NOT met (`3.78 < 4.0`, min score `2 < 3` on Criteria 4 & 5; 5 blocking issues).** |

## Clean-State Checklist Review
- **Verified**: Type-check/build/`31/31` tests, strict TS conventions, `< 200` lines across all source/test/doc files, `0` CRLF, all 4 shell suites, live pre-gate `verify --json` (`valid: true`), zero leaked `.harness/` lock/temp files.
- **Not Yet Ready for Commit**: Resolve all 5 blocking issues below and re-submit Iteration 2.

## Verdict
- **FAIL**

## Issues Found (Blocking)
1. **Torn multi-file transactions (`feature_list.json` vs `.harness/runtime-state.json`) fail recovery and wedge workspace state (`src/runtime/recovery-resume.ts` L70–91, `src/runtime/gate-applier.ts` L75–146, `src/runtime/state-machine.ts` L145–160, `src/runtime/state-verifier.ts` L151–171)**:
   - Crash after `saveFeatureCatalog` and before `saveRuntimeState` on PASS (`pass -> pass`), FAIL (`failed -> failed`), or `submitForReview` (`pending-review -> pending-review`) throws `ERR_ILLEGAL_TRANSITION` instead of reconciling cleanly (Probes 1–3).
   - `verifyActiveRunConsistency()` fails to flag a non-null `activeRun` referencing a feature whose `feature_list.json` status is already `"pass"` (Probe 1).
2. **Non-idempotent repeat `recoverAndResume()` after `artifact_invalid` silently returns `exitCode: 0` / `continue_phase` (`src/runtime/recovery-resume.ts` L70–93, `src/domain/transitions.ts` L67–74)**:
   - First `recoverAndResume()` on a stale/corrupt artifact returns `artifact_invalid` and transitions `phase` to `"recovering"`. A second call hits L92 and returns `action: "continue_phase"`, `errorCode: null`, CLI exit `0` (`ok: true`) (Probe 4).
   - `"recovering"` is not in `MAKER_LOCKED_SOURCES`, letting Maker transition `recovering -> implementing` while `feature.status` stays `"pending-review"`, wedging future `submitForReview()`.
3. **Missing `pre_submit` checkpoint persistence and hardcoded/unvalidated retry budgets (`src/runtime/state-machine.ts` L89 & L136–162, `src/runtime/run-helpers.ts` L64–94 & L109–141)**:
   - Violates Plan AC #3: `submitForReview()` / `buildSubmittedRun()` never writes a `"pre_submit"` checkpoint (Probe 6 & live `.harness/runtime-state.json`).
   - Violates Plan AC #1 & Feature AC #2: `maxSelfVerifyRetries` (`3`) and `maxInfraRetries` (`2`) are hardcoded literals with no public configuration API, and `startFeature("feat-a", 0)` accepts non-positive `maxIterations` (Probe 8).
4. **Path and symlink containment gaps in `recoverRunTransaction()` (`src/runtime/recovery-resume.ts` L41 & L70–74)**:
   - Does not validate `resolveEvaluationRoot(repoRoot)` or `assertSafeRelativePath(expectedRecordPath, "evaluations")` before probing the filesystem.
   - An `evaluations/` symlink to an empty external directory returns `action: "invoke_checker"` (exit `0`), and a crafted `active.featureId: "../escape"` calls `lstatSync` outside `evaluations/` and returns a traversal `expectedRecordPath` (Probe 7).
5. **Insufficient test coverage for core recovery, idempotency, security, and orchestrator requirements (`tests/runtime-recovery.test.ts`, `tests/review-orchestrator.test.ts`)**:
   - `appliedVerdictKeys`, `duplicateVerdictPrevented`, and `gate-applier.ts` L51 duplicate-verdict rejection are never executed by any test (only PASS recovery is tested, which clears `activeRun` to `null` and hits `idle`).
   - Missing tests for torn PASS/FAIL/submit writes, post-FAIL recovery, stale-lock recovery via `recoverAndResume()`, repeat `artifact_invalid`, dangling/escaping/`evaluations/` symlinks, configurable/validated budgets, `pre_submit` checkpoints, and orchestrator `FAIL`/`ok:false`/`missing_output`/`escalated` paths.

## Non-Blocking Observations (Recommended Polish)
1. **`maxInfraRetries` off-by-one ambiguity (`src/runtime/recovery-coordinator.ts` L120 vs `src/runtime/review-orchestrator.ts` L33–35)**: `nextAttempts >= maxInfraRetries` gives `0` retries for `maxInfraRetries = 1` and `1` retry (2 total attempts) for `2`, whereas `review-orchestrator.ts` L33–35 bounds turns at `maxInfraRetries + 1` (leaving L85 unreachable). Clarify and align both files.
2. **Schema validation of new runtime fields (`src/runtime/state-store.ts` L102–130)**: Validate `activeRun.retryBudgets` and optional array fields (`checkpoints`, `retryHistory`, `appliedVerdictKeys`) in `isValidRuntimeState()` so corrupt non-arrays fail cleanly with `ERR_SCHEMA_INVALID` instead of spreading strings or throwing `TypeError` (Probe 10).
3. **`src/runtime/review-orchestrator.ts` coupling & lock options**: Import `buildCheckerInputPacket` from `capability-detector.ts` (or `platform-adapter.ts`) rather than concrete `antigravity-adapter.ts`, and forward optional `lockOptions` to `RuntimeController` / `RecoveryCoordinator`.
4. **`recovery` & `post_gate` checkpoints**: Record `"recovery"` checkpoints when `recoverRunTransaction()` repairs/transitions state, and consider retaining `post_gate` metadata on PASS completion.
5. **`clean-state-checklist.md`**: Update from `antigravity-runtime-adapter` to `runtime-recovery` during Step 9 handoff once Iteration 2 passes.

## Recommendations for Generator (Iteration 2)
1. Reconcile torn multi-file transactions in `recoverRunTransaction()` (loading both `feature_list.json` and `.harness/runtime-state.json`):
   - Torn PASS (`feature.status === "pass"` while `activeRun` still active): validate the bound record/report via `evaluateQualityGate(..., { checkLiveSnapshot: false })`, finalize `completedRuns` (without duplicating `runId`), clear `activeRun = null`, and return `applied_pending_verdict` / `noop`.
   - Torn FAIL (`feature.status === "failed"` with `evaluationRecordPath === expectedRecordPath` while `activeRun` still `awaiting_review`/`under_review`): validate record and finish transitioning `activeRun` to `retrying`/`escalated` with `appliedVerdictKeys` & `post_gate` checkpoint.
   - Torn submit (`feature.status === "pending-review"` & `feature.lastRunId === active.runId` while `activeRun` is `self_verifying`/`checkpointed`): complete `runtime-state.json` transition to `awaiting_review` idempotently.
   - Update `verifyActiveRunConsistency()` in `src/runtime/state-verifier.ts` to flag an active run whose feature is already `"pass"`.
2. Handle `active.phase === "recovering"` explicitly in `recoverRunTransaction()` so repeated `recoverAndResume()` calls remain fail-closed (`artifact_invalid` preserving `lastErrorCode`/`lastErrorMessage` or re-checking the artifact) instead of returning `continue_phase` (`exitCode: 0`); also protect `"recovering"` in `MAKER_LOCKED_SOURCES` when `feature.status === "pending-review"`.
3. Persist a `"pre_submit"` checkpoint in `submitForReview()`/`buildSubmittedRun()`, accept configurable validated retry budgets (`{ maxIterations?, maxSelfVerifyRetries?, maxInfraRetries? }`, enforcing integers `>= 1`) in `startFeature()` / `createInitialRun()` (and optional CLI flags if desired).
4. In `recovery-resume.ts`, validate `resolveEvaluationRoot(repoRoot)` and `assertSafeRelativePath(expectedRecordPath, "evaluations")` before any filesystem probe, failing closed (`artifact_invalid`, `ERR_PATH_CONTAINMENT`) on `evaluations/` symlinks or unsafe `featureId`.
5. Expand `tests/runtime-recovery.test.ts` and `tests/review-orchestrator.test.ts` (splitting if needed to stay `< 200` lines/file) to cover all 5 blocking fix areas plus orchestrator `FAIL`/`ok:false`/`missing_output`/`escalated` paths, then submit Iteration 2 via the V2 runtime lifecycle.
