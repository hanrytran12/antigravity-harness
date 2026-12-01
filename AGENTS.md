# AGENTS.md — Operating Manual

> Concise operating manual for AI coding agents working in this repository.
> Read this file completely before taking any action. Detailed references live in linked files (progressive disclosure).

## Startup Rules

Execute these steps in exact order at the start of every session:

1. Read this file (`AGENTS.md`) completely.
2. Read `ANTIGRAVITY.md` for Antigravity + Neon specific rules.
3. Read `docs/ARCHITECTURE.md`, `docs/PRODUCT.md`, and `docs/RELIABILITY.md`.
4. Run `bash init.sh` to verify the harness and environment.
5. Read `feature_list.json` to inspect current feature states.
6. Read `progress.md` and `session-handoff.md` for prior session context.
7. Read `loop-state.md` to check the active maker-checker iteration.
8. Run `git log --oneline -10` to inspect recent commits.

## Harness Overview

This repository implements a 6-subsystem harness framework:

1. **Instructions** — `AGENTS.md`, `ANTIGRAVITY.md`, `docs/` define rules, architecture, and reliability standards.
2. **State** — `feature_list.json`, `progress.md`, `session-handoff.md`, `loop-state.md` persist progress across sessions.
3. **Verification** — `init.sh`, `clean-state-checklist.md`, `evaluator-rubric.md`, `tools/audit-harness.sh`, and automated tests prove work is complete.
4. **Scope** — `feature_list.json` enforces working on one feature at a time without scope drift.
5. **Session Lifecycle** — Initialize cleanly via `init.sh`, verify via `clean-state-checklist.md`, and hand off cleanly via `session-handoff.md`.
6. **Maker-Checker Loop** — `maker-prompt.md`, `checker-prompt.md`, `evaluations/`, and `loop-state.md` enforce independent verification and immutable audit trails before any feature passes.

## Maker-Checker Loop

Every feature must pass through the Maker-Checker Loop before completion:

```text
[1] GENERATOR (Maker) -> see maker-prompt.md
    - Picks ONE pending/failed feature from feature_list.json
    - Implements feature & runs self-verification (type-check, lint, tests)
    - Records specific evidence in feature_list.json
    - Sets status = "pending-review" & writes evaluation-request.md
    - Updates loop-state.md, stops editing code (never marks "pass"), and immediately spawns Evaluator via invoke_subagent
                 |
                 v
[2] EVALUATOR (Checker) -> see checker-prompt.md
    - Reads evaluation-request.md, code, feature_list.json, evaluator-rubric.md
    - Runs INDEPENDENT verification (init.sh, checks, tests, audit-harness.sh, code review)
    - Rejects vague evidence; demands file paths, test names, command output, logs
    - Writes verdict (PASS/FAIL) in evaluations/evaluation-report-<feature-id>-iter-<N>.md and updates loop-state.md
    - PASS -> sets feature_list.json status = "pass", verifiedBy = "evaluator", evidencePath
    - FAIL -> sets status = "failed" with actionable issues & recommendations
                 |
                 v
[3] FEEDBACK LOOP
    - If FAIL: Generator reads evaluations/evaluation-report-<feature-id>-iter-<N>.md, fixes issues, re-submits (back to [1]; escalate to Human if > 3 iterations)
    - If PASS: Generator updates progress.md & session-handoff.md, completes
               clean-state-checklist.md, commits cleanly, moves to next feature
```

### Non-Negotiable Loop Rules

- Generator **CANNOT** mark a feature `"pass"` by itself. Only the Evaluator can.
- Evaluator must run independent verification; never trust Generator's self-reported claims.
- Evaluator must reject vague evidence (`"works fine"`, `"looks good"`) and require specific proof (file paths, test names, command output, log excerpts).
- Generator must **NOT** override the Evaluator's verdict. Escalate disagreements to the human.
- Every loop iteration must be recorded in `loop-state.md`.
- The Generator MUST use the native Antigravity `invoke_subagent` tool to spawn the Evaluator. Do NOT wait for human intervention unless the loop exceeds 3 iterations.

## Workflow (Per Feature)

1. Pick **ONE** unfinished feature in `feature_list.json` with status `"pending"` or `"failed"`.
2. Implement the feature following `docs/` and repository conventions.
3. Run self-verification (type-check, tests, lint, `bash init.sh`).
4. If self-verification fails, fix issues and re-run until green.
5. When self-verification passes, set status to `"pending-review"`, write specific evidence to `feature_list.json`, create `evaluation-request.md`, and update `loop-state.md`.
6. **DO NOT STOP.** Immediately use the `invoke_subagent` tool to spawn an independent Evaluator. Provide the subagent with `checker-prompt.md` as the system prompt, a fresh context, and point it to `evaluation-request.md`, `feature_list.json`, and the modified code files.
7. **Wait** for the subagent to finish. Read the resulting `evaluations/evaluation-report-<feature-id>-iter-<N>.md`.
8. If verdict is **FAIL**: address all listed issues and return to step 2.
9. If verdict is **PASS**: update `progress.md` and `session-handoff.md`, complete `clean-state-checklist.md`, and commit only when the repository is safe to resume.
10. Move to the next feature.

## Scope Rules

- Work on **one feature at a time**. Never combine unrelated features in one iteration.
- Never modify `feature_list.json` to delete, hide, or water down unfinished work.
- Never set status to `"pass"` without independent Evaluator approval.
- Keep diffs minimal and strictly scoped to the active feature.

## Conventions

- **TypeScript**: Strict mode enabled (`"strict": true`).
- **Types**: No `any` without an inline comment justifying why it is unavoidable.
- **Exports**: Named exports only (no default exports).
- **Filenames**: `kebab-case` for source files, configs, and docs (except standard uppercase root docs).
- **File Length**: Strictly under 200 lines per file; decompose before exceeding.

## Definition of Done

A feature is done **only** when all 8 criteria are satisfied:

1. Type-check passes with zero errors.
2. All relevant tests pass.
3. Evaluator verdict is `PASS` in `evaluations/evaluation-report-<feature-id>-iter-<N>.md`.
4. `feature_list.json` has `status = "pass"` and `verifiedBy = "evaluator"`.
5. `progress.md` and `session-handoff.md` are updated.
6. `clean-state-checklist.md` is fully checked.
7. `loop-state.md` is updated with the final iteration outcome.
8. The corresponding evaluation report file is committed to the `evaluations/` directory (not overwritten).

## Antigravity-Specific Notes

See [ANTIGRAVITY.md](ANTIGRAVITY.md) for Neon model configuration, skill discovery, evaluator subagent spawning, command execution, and differences from Claude Code / Codex.
