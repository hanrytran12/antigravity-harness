# Architecture — Antigravity Harness V2

> Layered TypeScript/Node.js runtime architecture governing deterministic lifecycle control, quality gates, recovery, scope, and observability.

## System Overview

- **Purpose**: Provide a deterministic, crash-recoverable runtime layer coordinating the 6 engineering harness subsystems (Instructions, State, Verification, Scope, Session Lifecycle, Maker-Checker Loop).
- **Runtime**: Node.js `>= 22.0.0`, TypeScript (`"strict": true`, ESM, named exports only, zero runtime npm dependencies; devDependencies limited to `typescript` and `@types/node`).
- **Architectural Style**: Strictly acyclic layered architecture with every source module under 200 lines (`kebab-case`).

## Layer Diagram

```text
+---------------------------------------------------------------+
|  CLI Layer (`src/cli/`)                                       |
|    index.ts, commands.ts, query-commands.ts                   |
+---------------------------------------------------------------+
                               |
                               v
+---------------------------------------------------------------+
|  Runtime Control Layer (`src/runtime/`)                       |
|    state-machine.ts, state-store.ts, state-validators.ts,     |
|    state-verifier.ts, run-helpers.ts, quality-gate.ts,        |
|    gate-applier.ts, recovery-coordinator.ts,                  |
|    recovery-resume.ts, recovery-reconciler.ts,                |
|    review-orchestrator.ts, bootstrap-verifier.ts,             |
|    bootstrap-helpers.ts, context-planner.ts, scope-guard.ts,  |
|    scope-helpers.ts, event-fs.ts, event-logger.ts,            |
|    event-summary.ts, project-scaffolder.ts,                   |
|    scaffold-helpers.ts, scaffold-templates.ts                 |
+---------------------------------------------------------------+
                               |
                               v
+---------------------------------------------------------------+
|  Platform Adapter Layer (`src/adapters/`)                     |
|    platform-adapter.ts, capability-detector.ts,               |
|    antigravity-adapter.ts                                     |
+---------------------------------------------------------------+
                               |
                               v
+---------------------------------------------------------------+
|  Domain Layer (`src/domain/`) — Pure Rules & Schemas          |
|    types.ts, transitions.ts, evaluation-schema.ts             |
+---------------------------------------------------------------+
                               |
                               v
+---------------------------------------------------------------+
|  Shared Layer (`src/shared/`) — OS & Security Primitives      |
|    errors.ts, atomic-fs.ts, lock-inspector.ts,                |
|    workspace-lock.ts, path-guard.ts, snapshot-hash.ts,        |
|    redactor.ts                                                |
+---------------------------------------------------------------+
```

### Layer Boundary Rules

- Dependencies flow strictly downward (`cli -> runtime -> adapters -> domain -> shared`, with `cli/query-commands.ts` also invoking `adapters/` directly and `adapters/` never importing `runtime/`); zero circular imports (including type-only cycles).
- `src/domain/` stays pure with zero filesystem, process, or network I/O.
- Cross-cutting primitives (typed `HarnessErrorCode`, atomic temp+fsync+rename writes, exclusive `wx` locks, symlink-safe path containment, deterministic SHA-256 snapshot hashing, secret redaction) live exclusively in `src/shared/`.

## Deterministic 14-Phase Lifecycle

```text
idle -> bootstrap -> planning -> implementing -> self_verifying
     -> checkpointed -> awaiting_review -> under_review -> quality_gate
        |-- PASS -> final_verifying -> completed -> (activeRun cleared -> idle)
        |-- FAIL (within budget) -> retrying -> implementing
        |-- FAIL / infra exhausted -> escalated (human required)
        +-- corrupt artifact / crash -> recovering (Maker locked out)
```

- **Feature Statuses** (`feature_list.json`): `pending`, `pending-review`, `failed`, `pass`. Direct `pending -> pass` is rejected (`ERR_DIRECT_PASS_FORBIDDEN`).
- **Role Boundaries**: Maker cannot transition into protected review/completion phases (`awaiting_review`, `under_review`, `quality_gate`, `completed`) or escape `escalated`/`recovering` phases (`ERR_SELF_APPROVAL_FORBIDDEN` / `ERR_ILLEGAL_TRANSITION`).

## Canonical State & Storage Layout

| Path | Role | Mutability / Persistence |
|------|------|--------------------------|
| `.harness/runtime-state.json` | Canonical active run, phase history, retry budgets, checkpoints, `appliedVerdictKeys`, completed runs | Atomic temp + `fsync` + rename under workspace lock |
| `.harness/lock.json` | Exclusive (`wx`) lock (`lockId`, `pid`, `heartbeatAt`, `ttlMs`) | Stale recovery only on dead PID, expired TTL, or corrupt file past `2s` grace window |
| `feature_list.json` | Canonical feature catalog (`schemaVersion: "2.0.0"`, v1 auto-migrated) | Atomic JSON persistence |
| `.harness/context-manifest.json` | Progressive-disclosure startup context manifest | Generated via `harness context --persist` / `startFeature` |
| `.harness/events/run-<runId>.jsonl` | Append-only redacted lifecycle & command execution events | Archived to `.harness/archive/events/` after completion |
| `evaluations/evaluation-report-<id>-iter-<N>.md` & `evaluation-record-<id>-iter-<N>.json` | Immutable per-iteration Evaluator evidence & machine-readable record | Exclusive create (`wx`); never overwritten |
| `plans/<feature-id>.md` | Feature acceptance criteria & declared `Planned Files` scope globs | Required before `implementing` |
| `loop-state.md`, `progress.md`, `session-handoff.md`, `quality-document.md` | Human-readable projections synchronized at iteration/feature boundaries | Strictly `< 200` lines; old history archived under `.harness/archive/` |

## Maker-Checker Integration

1. **Maker** advances `start -> planning -> implementing -> self_verifying -> submit`, binding a byte-length-framed SHA-256 `snapshotHash`, then exports a sanitized `CheckerInputPacket` via `harness handoff`.
2. **Checker** runs independently, writes both `.md` report and `.json` record inside `evaluations/` (validated against traversal and symlink escapes), and invokes `harness gate <record>` which verifies schema, identity, live snapshot hash, rubric pass thresholds, mandatory command statuses, and absence of blocking issues before authorizing `PASS`.
3. **Architecture Enforcement**: Any layer violation, circular import, `any` usage, CRLF regression, or source/script/doc file `>= 200` lines triggers an Evaluator `FAIL` or CI failure.
