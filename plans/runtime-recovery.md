# Feature Plan: `runtime-recovery`

## Feature Metadata
- **Feature ID**: `runtime-recovery`
- **Priority**: P1
- **Dependencies**: `runtime-state-machine` (PASS), `quality-gate-enforcement` (PASS), `antigravity-runtime-adapter` (PASS)

## Acceptance Criteria
1. Configurable retry budgets enforced in code: `maxIterations` (default 3), `maxSelfVerifyRetries` (default 3), `maxInfraRetries` (default 2), plus configurable execution timeouts.
2. Retries record failure category (`implementation` vs `infrastructure`), attempt counts, and explicit reasons; exhausted budgets transition to `escalated` and reject further automatic retries (`ERR_RETRY_BUDGET_EXHAUSTED`).
3. Structured checkpoints are persisted atomically before and after critical operations (`pre_submit`, `pre_checker`, `post_checker`, `post_gate`) without discarding uncommitted user workspace files.
4. Idempotent `recoverAndResume()` detects and recovers:
   - stale workspace locks,
   - crash after submission before Checker invocation (`action: "invoke_checker"`),
   - crash after Checker completion before state update (`action: "applied_pending_verdict"`, idempotent with zero duplicate verdicts on repeat calls),
   - stale/missing/corrupt evaluation artifacts during recovery (`action: "artifact_invalid"` / `escalated`),
   - exhausted escalation state (`action: "await_human_escalation"`).
5. `ReviewOrchestrator` executes bounded Checker invocation + recovery + quality gate without infinite loops.
6. CLI exposes `harness recover [--json]` and `src/cli/index.ts` is decomposed cleanly below 160 lines.
7. Comprehensive unit tests cover all crash, timeout, duplicate-resume, budget-exhaustion, and user-file-preservation scenarios.

## Planned Files
- `src/domain/types.ts` (optional `checkpoints`, `retryHistory`, `appliedVerdictKeys`, `escalationReason`, `RetryBudgetOptions` — backward-compatible)
- `src/domain/transitions.ts` (protect `recovering` from Maker bypass)
- `src/runtime/run-helpers.ts`, `src/runtime/state-machine.ts`, `src/runtime/state-store.ts`, `src/runtime/state-verifier.ts` (configurable validated retry budgets, `pre_submit` checkpoint, schema validation, torn-state verification)
- `src/runtime/recovery-reconciler.ts`, `src/runtime/recovery-resume.ts`, `src/runtime/recovery-coordinator.ts`
- `src/runtime/review-orchestrator.ts`
- `src/runtime/gate-applier.ts` (record `appliedVerdictKeys` & `post_gate` checkpoint for idempotency)
- `src/cli/commands.ts` & `src/cli/index.ts` (clean CLI decomposition + `recover` command + retry budget flags)
- `tests/runtime-recovery.test.ts`, `tests/runtime-recovery-edge.test.ts`, `tests/review-orchestrator.test.ts`
