# Reliability & Observability — Antigravity Harness V2

> Reliability engineering guarantees, structured event logging, crash recovery, redaction, bootstrap safety, and trust boundaries.

## Structured Runtime Observability (`.harness/events/`)

### Event Schema (Append-Only JSONL)
Every lifecycle transition, submission, scope approval, retry, recovery, Checker invocation/result, command execution, quality gate verdict, escalation, and completion is appended as a single-line redacted JSON object to `.harness/events/run-<runId>.jsonl`:

```json
{
  "schemaVersion": "2.0.0",
  "eventId": "evt-20261202041637-7fea893e",
  "timestamp": "2026-12-02T04:16:37.080Z",
  "runId": "run-20261202035552-351afd6e",
  "featureId": "ci-quality-enforcement",
  "iteration": 1,
  "iterationId": "ci-quality-enforcement-iter-1",
  "role": "evaluator",
  "phase": "quality_gate",
  "eventType": "command_executed",
  "outcome": "ok",
  "command": "npm test",
  "exitCode": 0,
  "evidenceRef": "evaluations/evaluation-report-ci-quality-enforcement-iter-1.md",
  "details": { "status": "PASS", "mandatory": true }
}
```

### Secret Redaction (`src/shared/redactor.ts`)
- All event details and string fields pass through `redactValue()` / `redactString()` before writing to disk.
- Masks sensitive object keys (`token`, `secret`, `password`, `authorization`, `cookie`, `apiKey`, `credential`, `privateKey`), Bearer/Authorization/Cookie headers, `gh[pousr]_` tokens, `sk_(live|test)_` keys, JWTs (`eyJ`/`eyI`), full and truncated PEM private key blocks, URI credentials, JSON-quoted secrets, escaped quotes, `Buffer`/`Uint8Array`, `Error`, `Invalid Date`, and circular references.

### Archival & Context Hygiene
- Active runs log under `.harness/events/`; completed run logs archive cleanly via `harness events --archive` to `.harness/archive/events/` with newline-safe merging (refuses to archive an active run).
- `harness events [--run <id>] --json` reconstructs timelines, iteration sets, command counts, retry counts, recovery counts, and escalation counts across both active and archived logs.
- Long-lived human ledgers (`loop-state.md`) archive completed history into `.harness/archive/loop-state-history-part-*.md` to stay strictly `< 200` lines.

## Persistence, Locking & Crash Recovery

- **Atomic Writes (`src/shared/atomic-fs.ts`)**: All canonical JSON mutations write to a sibling `.tmp-*` file, `fsync`, and atomically `rename`, cleaning up temp files on error so interrupted writes never corrupt persistent state.
- **Workspace Lock (`src/shared/workspace-lock.ts`)**: Exclusive create (`O_EXCL` / `wx`) at `.harness/lock.json` prevents concurrent state corruption. Stale locks are recovered only when the owner PID is dead, the lock TTL (`15 min` default) has expired, or a corrupt file is older than `corruptGraceMs` (`2s`, preventing TOCTOU races on newly created locks).
- **Bounded Retry Budgets (`src/runtime/recovery-coordinator.ts`)**:
  - `maxIterations` (default `3`): Maker–Checker FAIL retry budget.
  - `maxSelfVerifyRetries` (default `3`): Maker self-verification retry budget.
  - `maxInfraRetries` (default `2`): Checker infrastructure/timeout retry budget (`N` retries = `N + 1` bounded attempts).
  - Exhausting any budget transitions the run to `escalated`, locking out Maker transitions until human intervention.
- **Idempotent Crash Recovery (`harness recover --json`)**:
  - Persists `pre_submit`, `pre_checker`, `post_checker`, `post_gate`, and `recovery` checkpoints.
  - Reconciles crashes before Checker invocation (`invoke_checker`), crashes after Checker wrote artifacts (`applied_pending_verdict`), and torn PASS/FAIL/submit writes between `feature_list.json` and `.harness/runtime-state.json`.
  - Tracks `appliedVerdictKeys` to guarantee zero duplicate verdict applications.
  - Never discards uncommitted user files during recovery; fails closed (`recovering`, exit `1`) on corrupt/tampered evaluation artifacts.

## Safe Bootstrap & Clean State Management

- **Read-Only Default (`bash init.sh` / `harness bootstrap --verify-only`)**: Verifies harness files, JSON objects, executable LF scripts, `node_modules` presence, and mandatory `check`/`test` scripts without running `npm install`.
- **Explicit Lockfile Setup (`bash init.sh --setup` / `harness bootstrap --setup`)**: Runs `npm ci` strictly when `package-lock.json` or `npm-shrinkwrap.json` exists; fails closed otherwise.
- **Fail-Closed Verification**: Missing `check` script or placeholder `"Error: no test specified"` fails bootstrap; results report distinct `PASS`, `FAIL`, `SKIP`, and `N/A` counts.
- **Clean-State Gate**: Validate `clean-state-checklist.md`, remove transient `evaluation-request.md`, archive completed events, and run `harness verify --json` before committing.

## Security, Containment & Trust Boundaries

- **Path & Symlink Containment (`src/shared/path-guard.ts`)**: Rejects path traversal (`..`), absolute paths, Windows drive letters, NUL/control characters, symlinked directories, and dangling symlinks across `evaluations/`, `plans/`, `.harness/events/`, and `.harness/archive/events/`. Pre-write containment checks execute before saving canonical state so failed calls leave zero orphaned runs.
- **Trust Boundary Honesty**: Local runtime guards are deterministic process guardrails under a shared local OS account — **not** cryptographic role isolation. Independent merge-time enforcement requires GitHub Actions CI (`.github/workflows/harness-ci.yml`, `tools/ci-verify.sh`) paired with human-configured branch protection ([docs/CI-ENFORCEMENT.md](CI-ENFORCEMENT.md)).
