# Feature Plan: `harness-v2-final-audit`

## Feature Metadata
- **Feature ID**: `harness-v2-final-audit`
- **Priority**: P2
- **Dependencies**: `runtime-state-machine`, `quality-gate-enforcement`, `antigravity-runtime-adapter`, `runtime-recovery`, `safe-bootstrap`, `context-planning-management`, `runtime-observability`, `lifecycle-e2e-testing`, `ci-quality-enforcement`

## Acceptance Criteria
1. `AGENTS.md`, `ANTIGRAVITY.md`, `README.md`, `docs/`, maker/checker prompts, and `SKILL.md` are updated and contradiction-free.
2. Trust model, limitations, 200-line policy refinement, and `v1 -> v2` migration path are documented.
3. A newly scaffolded project cleanly runs the upgraded v2 lifecycle and passes all audits.

## Planned Files
- `plans/harness-v2-final-audit.md`
- `README.md`
- `AGENTS.md`
- `ANTIGRAVITY.md`
- `docs/ARCHITECTURE.md`
- `docs/PRODUCT.md`
- `docs/RELIABILITY.md`
- `docs/E2E-VERIFICATION.md`
- `maker-prompt.md`
- `checker-prompt.md`
- `evaluator-rubric.md`
- `quality-document.md`
- `skills/harness-creator/SKILL.md`
- `tests/scaffold-verification.test.ts`
- `feature_list.json`
- `loop-state.md`

## Implementation Plan
1. Create `README.md` (< 195 lines, LF) documenting installation, configuration, complete 16-command CLI contract, V2 Maker-Checker workflow, crash recovery, extension points, honest trust model & limitations, 200-line policy refinement, and `v1 -> v2` migration path.
2. Align `AGENTS.md`, `ANTIGRAVITY.md`, `docs/ARCHITECTURE.md`, `docs/PRODUCT.md`, `docs/RELIABILITY.md`, `maker-prompt.md`, `checker-prompt.md`, `evaluator-rubric.md`, `quality-document.md`, and `skills/harness-creator/SKILL.md` to the V2 runtime controller, removing obsolete root `evaluation-report.md` references and generic placeholders while preserving every `audit-harness.sh` invariant and keeping every doc strictly `< 200` lines with pure LF.
3. Add `tests/scaffold-verification.test.ts` verifying (a) a newly scaffolded fresh project cleanly runs the full V2 lifecycle and passes `init.sh`, `audit-harness.sh`, `ci-verify.sh`, `harness verify`, and `harness events --archive`, (b) V1 -> V2 transparent schema migration preserves legacy passed features, and (c) repo-wide documentation alignment, CLI coverage, `< 200`-line compliance, and pure LF hygiene.
