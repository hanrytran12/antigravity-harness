# Feature Plan: `context-planning-management`

## Feature Metadata
- **Feature ID**: `context-planning-management`
- **Priority**: P1
- **Dependencies**: `runtime-state-machine` (PASS), `runtime-recovery` (PASS)

## Acceptance Criteria
1. Features require non-empty `acceptanceCriteria` and a valid contained persistent plan file at `plans/<feature-id>.md` before transitioning `planning -> implementing` (`ERR_PLAN_REQUIRED`).
2. Features with unresolved dependencies cannot start automatically (`ERR_DEPENDENCY_UNRESOLVED`) and `selectNextEligibleFeature()` surfaces blocked features accurately.
3. Minimal progressive-disclosure startup context manifest (`buildStartupContextManifest` / `harness context`) includes only active feature, active plan, and essential startup files while excluding historical evaluation/plan archives, and survives session interruption via `.harness/context-manifest.json`.
4. Scope guard (`checkFeatureScope` / `harness scope-check`) validates changed files against declared `scopeGlobs` and `plans/<feature-id>.md` planned files, fails closed on unexpected scope expansion (`ERR_SCOPE_VIOLATION`), and requires explicit recorded approval (`approveScopeExpansion` / `harness scope-approve`) for material scope changes.
5. Automated unit tests verify planning gates, symlink/path containment, dependency gating, manifest persistence, and scope violation + approval flows.

## Planned Files
- `src/domain/types.ts`
- `src/runtime/state-validators.ts`
- `src/runtime/state-store.ts`
- `src/runtime/context-planner.ts`
- `src/runtime/scope-helpers.ts`
- `src/runtime/scope-guard.ts`
- `src/runtime/state-machine.ts`
- `src/cli/commands.ts`
- `src/cli/index.ts`
- `tests/fixture-helper.ts`
- `tests/context-planning.test.ts`
- `tests/scope-guard.test.ts`
