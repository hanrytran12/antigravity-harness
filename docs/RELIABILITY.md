# Reliability & Observability

> Engineering reliability standards for projects built on this harness.

## Structured Logging

### Format
All application logs must be single-line structured JSON:

```json
{
  "timestamp": "2026-01-01T00:00:00.000Z",
  "level": "info",
  "service": "example-service",
  "event": "operation.completed",
  "durationMs": 12,
  "context": {}
}
```

### Log Levels
- `error` — Failed operations requiring attention or retry.
- `warn` — Recoverable anomalies, fallback paths, or threshold warnings.
- `info` — Startup/shutdown lifecycle and key business milestones.
- `debug` — Detailed diagnostic state (disabled by default in production).

### Service Logging Points
- Service startup and shutdown (config summary without secrets).
- Entry/exit and latency of external I/O calls (DB, HTTP, filesystem).
- Validation failures and boundary error handlers.

## Clean State Management

### Reset Mechanism
- Provide a repeatable clean-state procedure (e.g., removing temp artifacts, resetting local fixtures, verifying `git status`).
- Validate workspace readiness using `clean-state-checklist.md` before every commit.

### When to Use
- Before starting a new feature iteration after a failed run.
- Before handing off to the next session via `session-handoff.md`.
- Whenever tests fail due to stale state or leftover fixtures.

## Benchmarking

### Overview
Track latency, throughput, and memory regressions against targets in `docs/PRODUCT.md`.

### Tasks
- Define deterministic benchmark scenarios for critical paths.
- Capture baseline numbers before optimizing or refactoring.
- Record benchmark outputs as evidence in `feature_list.json` when applicable.

### Running
- Execute project benchmark script once added (e.g., `npm run bench`).

## Cleanup Scanner

### Checks
Periodically audit the repository for drift and hygiene regressions:
- Unused files, dead exports, or files exceeding 200 lines.
- Missing or broken harness files across all 6 subsystems.
- Untracked sensitive files or stale logs.

### Running
- Run `bash init.sh` for environment and file checks.
- Run `bash tools/audit-harness.sh .` for full 6-subsystem compliance auditing.

## Maker-Checker Observability

The Maker-Checker loop produces a permanent, auditable trail across three files:

1. **`loop-state.md`**: Live ledger of iteration counts, timestamps, verdicts, report links (`Details`), failure reasons, and fixes applied.
2. **`evaluations/evaluation-report-<feature-id>-iter-<N>.md`**: Immutable per-iteration independent verification outputs, evidence quality rating (`SPECIFIC` vs `VAGUE`), and rubric scores.
3. **`feature_list.json`**: Machine-readable history of `status`, `evidencePath`, `evidence`, `testedAt`, `verifiedBy`, `verifiedAt`, and `loopIterations` for every feature.
