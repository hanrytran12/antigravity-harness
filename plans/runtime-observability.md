# Feature Plan: `runtime-observability`

## Feature Metadata
- **Feature ID**: `runtime-observability`
- **Priority**: P1
- **Dependencies**: `runtime-state-machine` (PASS), `runtime-recovery` (PASS)

## Acceptance Criteria
1. Structured append-only JSONL runtime events under `.harness/events/run-<runId>.jsonl` capture `timestamp`, `runId`, `featureId`, `iteration`, `iterationId`, `role`, `phase`, `eventType`, `outcome`, and optional `command`, `exitCode`, `durationMs`, `evidenceRef`, `errorCode`, and `details` across lifecycle transitions, submissions, checker invocations, retries, recoveries, scope approvals, quality gates, and escalations.
2. Complete feature lifecycle timelines and operational summaries can be reconstructed deterministically from recorded JSONL events (`reconstructRunTimeline`, `buildObservabilitySummary`, CLI `harness events`).
3. Secrets and sensitive patterns (API keys, tokens, JWTs, Bearer/Basic headers, PEM private keys, URI credentials, and sensitive object fields) are deterministically redacted before persistence so raw JSONL files never contain raw secrets.
4. Historical events archive cleanly into `.harness/archive/events/` separately from active startup context (refusing to archive an active run), while timeline queries read both active and archived logs; path/symlink containment is enforced on event/archive directories.
5. Honest trust documentation notes that local JSONL files are operational append-only audit logs under local filesystem trust, not cryptographically tamper-proof.

## Planned Files
- `src/shared/redactor.ts`
- `src/runtime/event-fs.ts`
- `src/runtime/event-logger.ts`
- `src/runtime/event-summary.ts`
- `src/runtime/state-machine.ts`
- `src/runtime/gate-applier.ts`
- `src/runtime/recovery-coordinator.ts`
- `src/runtime/review-orchestrator.ts`
- `src/runtime/scope-guard.ts`
- `src/cli/query-commands.ts`
- `src/cli/commands.ts`
- `src/cli/index.ts`
- `tests/redactor.test.ts`
- `tests/observability.test.ts`
- `tests/observability-edge.test.ts`
- `.harness/archive/loop-state-history-part-1.md`
