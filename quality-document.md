# Quality Document

> Narrative quality summary maintained across feature milestones.
> Links objective verification evidence, rubric scores, and Maker-Checker audit trails.

## Executive Summary

- **Project**: `harness-template`
- **Harness Version**: 6-Subsystem Framework + Maker-Checker Loop
- **Target Stack**: TypeScript / Node.js with Antigravity + Neon
- **Current Status**: Template initialized; pending first feature evaluation cycle.

## Scoring Summary

| Rubric Criterion | Latest Score (1-5) | Target | Verification Source |
|------------------|--------------------|--------|---------------------|
| Build & Compile | Pending | >= 4 | `init.sh`, `npm run check`, `npm test` |
| Harness Completeness | Pending | >= 4 | `tools/audit-harness.sh` |
| Documentation Quality | Pending | >= 4 | Manual review (`AGENTS.md`, `docs/`) |
| State Management | Pending | >= 4 | `feature_list.json`, `loop-state.md` |
| Verification Mechanisms | Pending | >= 4 | `init.sh`, `clean-state-checklist.md` |
| Scope Control | Pending | >= 4 | Git diff & `feature_list.json` |
| Session Lifecycle | Pending | >= 4 | `progress.md`, `session-handoff.md` |
| Maker-Checker Loop | Pending | >= 4 | `evaluation-report.md`, `loop-state.md` |
| Evidence Quality | Pending | >= 4 | `feature_list.json` evidence fields |

## Evidence of Quality

### Build & Static Analysis
- Type-check command (`npm run check`): Pending project initialization.
- Build command (`npm run build`): Pending project initialization.
- File conventions (strict TS, named exports, kebab-case, < 200 lines): Enforced by `AGENTS.md` and Evaluator review.

### Runtime Verification
- Startup verification: Confirmed via `bash init.sh` (must exit 0).
- Functional tests: Run independently by Evaluator on every `"pending-review"` submission.

### Observability & Reliability
- Structured JSON logging standard documented in `docs/RELIABILITY.md`.
- Clean-state verification enforced via `clean-state-checklist.md`.

### Performance
- Project latency, throughput, and memory targets defined in `docs/PRODUCT.md`.
- Benchmarking workflow documented in `docs/RELIABILITY.md`.

## Maker-Checker Loop Evidence

Independent verification is proven through three synchronized artifacts:

1. **`evaluation-report.md`**: Records independent command results, evidence quality rating (`SPECIFIC` vs `VAGUE`), rubric scores, and final `PASS` / `FAIL` verdict.
2. **`loop-state.md`**: Tracks every Maker-Checker iteration, timestamps, issues raised on `FAIL`, and fixes verified in subsequent rounds.
3. **`feature_list.json`**: Stores concrete `evidence`, `testedAt`, `verifiedBy` (must equal `"evaluator"` on pass), `verifiedAt`, and `loopIterations`.

## Cross-Verification Matrix

| Artifact | Purpose | Checked By | Status |
|----------|---------|------------|--------|
| `clean-state-checklist.md` | Pre-commit & session-end gate | Maker + Evaluator | Template ready |
| `evaluator-rubric.md` | Objective 1-5 scoring standard | Evaluator | Template ready |
| `feature_list.json` | Single source of truth for feature status | Maker (review) / Evaluator (pass/fail) | Template ready |
| `init.sh` | Environment & file integrity bootstrap | Maker + Evaluator | Verified on setup |
| `tools/audit-harness.sh` | 6-subsystem structural audit | Maker + Evaluator | Verified on setup |
