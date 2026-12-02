# End-to-End Lifecycle Verification

> Covers Feature 8 (`lifecycle-e2e-testing`) — 20 mandatory behavioral scenarios executed in isolated temporary workspaces.

## 1. Boundary: Simulated E2E Tests vs Real Antigravity Integration

This repository strictly separates **simulated deterministic E2E tests** from **real Antigravity integration evidence**:

| Layer | Execution Mechanism | What It Proves | What It Does NOT Prove |
|-------|---------------------|----------------|------------------------|
| **Simulated E2E Suite** (`npm run test:e2e`, `tests/e2e-*.test.ts`) | Real Node.js V2 runtime, CLI (`runCli`), atomic FS, workspace locks, git repos, real `bash init.sh` & `bash tools/audit-harness.sh`, paired with deterministic mock `CheckerExecutor` functions | Deterministic FSM transitions, quality gate schema/hash/role validation, retry budgets, timeouts, crash/torn-write recovery, symlink/traversal containment, scope enforcement, and fail-closed bootstrap | Does **not** prove live Antigravity `invoke_subagent` invocation (Node.js has no programmatic SDK to invoke Antigravity agent tools directly) |
| **Real Antigravity Integration Evidence** (`evaluations/evaluation-report-*-iter-*.md` & `evaluations/evaluation-record-*-iter-*.json`) | Actual fresh-context Evaluator subagents launched via native Antigravity `invoke_subagent` (`checker-prompt.md`) during V2 feature delivery | Real multi-turn Maker -> `harness submit` -> `harness handoff` -> fresh-context Evaluator independent verification -> `harness gate` -> retry/PASS lifecycle on live workspace | Single local OS account/filesystem trust boundary (documented in `plans/harness-v2-upgrade.md` §6) |

Simulated test results are **never** presented as real Antigravity platform execution evidence.

## 2. Automated 20-Scenario Behavioral Matrix

Run with `npm run test:e2e` (also executed as part of `npm test`).

| # | Scenario | Test File | Test Name |
|---|----------|-----------|-----------|
| S01 | Successful feature lifecycle | `tests/e2e-lifecycle-core.test.ts` | `S01: completes full feature lifecycle via CLI, mock Checker PASS, gate, verify, and event archival` |
| S02 | Maker self-verification failure | `tests/e2e-lifecycle-core.test.ts` | `S02: handles Maker self-verification failure with bounded recovery and exhaustion escalation` |
| S03 | Checker FAIL followed by successful retry | `tests/e2e-lifecycle-core.test.ts` | `S03: handles Checker FAIL followed by successful retry while preserving both immutable reports` |
| S04 | Maximum retry exhaustion | `tests/e2e-lifecycle-core.test.ts` | `S04: escalates and blocks Maker after maximum Maker-Checker iterations are exhausted` |
| S05 | Checker invocation failure | `tests/e2e-lifecycle-core.test.ts` | `S05: retries Checker invocation failures within infrastructure budget and escalates on exhaustion` |
| S06 | Checker timeout | `tests/e2e-lifecycle-core.test.ts` | `S06: aborts hung Checker on timeout, records infrastructure retry, and escalates when exhausted` |
| S07 | Missing evaluation report | `tests/e2e-lifecycle-gate.test.ts` | `S07: rejects missing evaluation report both in adapter output check and direct quality gate` |
| S08 | Malformed evaluation report | `tests/e2e-lifecycle-gate.test.ts` | `S08: rejects malformed evaluation JSON and schema-invalid records without authorizing PASS` |
| S09 | Fabricated evaluator metadata | `tests/e2e-lifecycle-gate.test.ts` | `S09: rejects fabricated verifiedBy metadata and maker-authored evaluation records` |
| S10 | Stale evaluation approval | `tests/e2e-lifecycle-gate.test.ts` | `S10: rejects stale evaluation approval after reviewed source files are modified` |
| S11 | Illegal state transition | `tests/e2e-lifecycle-gate.test.ts` | `S11: blocks illegal feature status transitions (pending->pass) and Maker protected phase jumps` |
| S12 | Concurrent feature execution | `tests/e2e-lifecycle-gate.test.ts` | `S12: rejects concurrent feature execution and live workspace lock contention` |
| S13 | Interrupted state persistence | `tests/e2e-lifecycle-recovery.test.ts` | `S13: preserves canonical state on interrupted atomic writes and recovers expired/corrupt locks safely` |
| S14 | Crash before Checker invocation | `tests/e2e-lifecycle-recovery.test.ts` | `S14: recovers crash before Checker invocation without discarding uncommitted user files` |
| S15 | Crash after Checker completion | `tests/e2e-lifecycle-recovery.test.ts` | `S15: reconciles crash after Checker completion (pending verdict and torn PASS write) without duplicate verdicts` |
| S16 | Resume after interruption | `tests/e2e-lifecycle-recovery.test.ts` | `S16: resumes cleanly after interruption, preserves context manifest, and stays fail-closed on invalid artifacts` |
| S17 | Path traversal and symlink escape | `tests/e2e-lifecycle-security.test.ts` | `S17: blocks path traversal and symlink escapes across evaluations, plans, and events atomically` |
| S18 | Unauthorized source changes after approval | `tests/e2e-lifecycle-security.test.ts` | `S18: detects unauthorized post-approval source changes and out-of-scope edits, blocking Maker self-approval` |
| S19 | Missing mandatory verification commands | `tests/e2e-lifecycle-security.test.ts` | `S19: fails closed when mandatory verification commands are missing or placeholders (runtime + real init.sh)` |
| S20 | All features completed successfully | `tests/e2e-lifecycle-security.test.ts` | `S20: completes all dependent features cleanly, passes verify + real audit-harness.sh, and archives event logs` |

## 3. Real Antigravity Subagent Integration Runs (Observed)

Real fresh-context `invoke_subagent` Evaluator runs (`checker-prompt.md`) have been executed and archived immutably in `evaluations/` for every completed V2 feature (Features 1–2 archived `.md` reports prior to live `harness gate` JSON record adoption in Features 3–9):

- `runtime-state-machine`: Iter 1 FAIL -> Iter 2 PASS (`evaluations/evaluation-report-runtime-state-machine-iter-2.md`)
- `quality-gate-enforcement`: Iter 1 FAIL -> Iter 2 FAIL -> Iter 3 PASS (`evaluations/evaluation-report-quality-gate-enforcement-iter-3.md`)
- `antigravity-runtime-adapter`: Iter 1 FAIL -> Iter 2 PASS (`evaluations/evaluation-report-antigravity-runtime-adapter-iter-2.md`, `harness gate` record)
- `runtime-recovery`: Iter 1 FAIL -> Iter 2 PASS (`evaluations/evaluation-report-runtime-recovery-iter-2.md`, `harness gate` record)
- `safe-bootstrap`: Iter 1 FAIL -> Iter 2 PASS (`evaluations/evaluation-report-safe-bootstrap-iter-2.md`, `harness gate` record)
- `context-planning-management`: Iter 1 FAIL -> Iter 2 PASS (`evaluations/evaluation-report-context-planning-management-iter-2.md`, `harness gate` record)
- `runtime-observability`: Iter 1 FAIL -> Iter 2 PASS (`evaluations/evaluation-report-runtime-observability-iter-2.md`, `harness gate` record)
- `lifecycle-e2e-testing`: Iter 1 PASS (`evaluations/evaluation-report-lifecycle-e2e-testing-iter-1.md`, `harness gate` record)
- `ci-quality-enforcement`: Iter 1 FAIL -> Iter 2 PASS (`evaluations/evaluation-report-ci-quality-enforcement-iter-2.md`, `harness gate` record)
