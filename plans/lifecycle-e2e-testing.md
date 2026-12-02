# Feature Plan: `lifecycle-e2e-testing`

## Feature Metadata
- **Feature ID**: `lifecycle-e2e-testing`
- **Priority**: P1
- **Dependencies**: `runtime-state-machine`, `quality-gate-enforcement`, `antigravity-runtime-adapter`, `runtime-recovery`, `safe-bootstrap`, `context-planning-management`, `runtime-observability`

## Acceptance Criteria
1. All 20 mandatory lifecycle scenarios pass reproducibly in isolated temporary workspaces.
2. Simulated integration tests are clearly separated from real Antigravity integration evidence.
3. All existing shell and unit regression tests continue to pass.

## Planned Files
- `plans/lifecycle-e2e-testing.md`
- `package.json`
- `docs/E2E-VERIFICATION.md`
- `tests/e2e-helper.ts`
- `tests/e2e-lifecycle-core.test.ts`
- `tests/e2e-lifecycle-gate.test.ts`
- `tests/e2e-lifecycle-recovery.test.ts`
- `tests/e2e-lifecycle-security.test.ts`
- `feature_list.json`
- `loop-state.md`

## Implementation Plan
1. Add `npm run test:e2e` script to `package.json` targeting `dist/tests/e2e-*.test.js` (also included in `npm test`).
2. Implement `tests/e2e-helper.ts` providing isolated temporary git + harness workspaces, deterministic mock Checker executors, evaluation artifact writers, and cross-platform Bash runner for real `init.sh` / `tools/audit-harness.sh` execution.
3. Implement 20 numbered behavioral scenarios across 4 focused suites (each strictly `< 200` lines, pure LF, strict TS):
   - `tests/e2e-lifecycle-core.test.ts`: S01–S06 (happy path, self-verify failure, Checker FAIL->PASS retry, max retry exhaustion, Checker invocation failure, Checker timeout).
   - `tests/e2e-lifecycle-gate.test.ts`: S07–S12 (missing report, malformed report, fabricated metadata, stale approval, illegal transitions, concurrent feature/lock execution).
   - `tests/e2e-lifecycle-recovery.test.ts`: S13–S16 (interrupted state persistence, crash before Checker invocation, crash after Checker completion / torn writes, resume after interruption).
   - `tests/e2e-lifecycle-security.test.ts`: S17–S20 (path traversal & symlink escape, unauthorized source changes after approval / scope guard, missing mandatory verification commands via bootstrap & real `init.sh`, all features completed + real `audit-harness.sh` + event log archival).
4. Document the scenario matrix and explicit boundary between simulated E2E tests and real Antigravity subagent integration evidence in `docs/E2E-VERIFICATION.md`.
