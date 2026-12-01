# Feature Plan: `runtime-state-machine`

## Feature Metadata
- **Feature ID**: `runtime-state-machine`
- **Priority**: P0
- **Dependencies**: None
- **Target Branch**: `main`

## Acceptance Criteria
1. Explicit lifecycle phases (`idle`, `bootstrap`, `planning`, `implementing`, `self_verifying`, `checkpointed`, `awaiting_review`, `under_review`, `quality_gate`, `retrying`, `recovering`, `escalated`, `final_verifying`, `completed`) and legal transition graph enforced deterministically.
2. Feature statuses (`pending`, `pending-review`, `failed`, `pass`) remain backward-compatible and separate from execution phase; direct `pending -> pass` is rejected.
3. Every run receives a unique `runId` and `iterationId`; only one active feature is permitted at a time.
4. Workspace locking (`.harness/lock.json`) uses exclusive atomic creation (`wx`), rejects concurrent execution, and safely recovers stale locks (expired TTL or dead local PID).
5. Atomic state persistence (temp file + `fsync` + atomic rename) prevents partial corruption and preserves existing `feature_list.json` history with schema versioning (`2.0.0`).
6. Machine-readable error codes (`HarnessErrorCode`) returned on all invalid operations.
7. Minimal CLI supports `status`, `start <feature-id>`, `transition <phase>`, `submit`, `resume`, `verify`.
8. Automated `node:test` unit suite verifies valid/illegal transitions, concurrency lock rejection, stale lock recovery, atomic persistence, backward-compatible history, and CLI commands.

## Planned Files & Scope
- `package.json`, `tsconfig.json`, `package-lock.json` (TypeScript strict ESM, zero runtime deps)
- `src/shared/errors.ts`, `src/shared/atomic-fs.ts`, `src/shared/workspace-lock.ts`
- `src/domain/types.ts`, `src/domain/transitions.ts`
- `src/runtime/state-store.ts`, `src/runtime/state-machine.ts`
- `src/cli/index.ts`
- `tests/state-machine.test.ts`
- `.gitignore` (ignore `.harness/lock.json` and `.harness/.tmp-*`)
- `tools/audit-harness.sh` (document & exempt machine-readable `feature_list.json` from the 200-line source/doc limit per V2 plan)

## Verification Plan
- `npm run check` (`tsc --noEmit`)
- `npm run build` (`tsc`)
- `npm test` (`node --test`)
- `bash init.sh`
- `bash tools/audit-harness.sh .`
- `bash tools/test-init.sh`
- `bash tools/test-audit-harness.sh`
