---
name: harness-creator
description: Scaffold a production-grade harness for a new project in minutes, including maker-checker loop.
---

# Harness Creator

## Description
Scaffold a production-grade harness for a new project in minutes, including maker-checker loop.

## When to Use
When starting a new project or improving an existing repo's harness.

## Instructions
1. Read the harness template files in the repo root.
2. Customize `AGENTS.md`, `feature_list.json`, and `docs/` for the new project.
3. Run `bash init.sh` to verify.
4. Run `bash tools/audit-harness.sh .` to audit.
5. Begin working on the first feature using maker-checker loop.

## Files to Create
- `AGENTS.md`, `ANTIGRAVITY.md`
- `init.sh`, `feature_list.json`, `progress.md`, `session-handoff.md`, `clean-state-checklist.md`
- `evaluator-rubric.md`, `quality-document.md`
- `maker-prompt.md`, `checker-prompt.md`, `evaluation-report.md`, `loop-state.md`
- `docs/ARCHITECTURE.md`, `docs/PRODUCT.md`, `docs/RELIABILITY.md`
- `tools/audit-harness.sh`, `plans/.gitkeep`, `.gitignore`

## Example Usage
"Use harness-creator to scaffold a harness with maker-checker loop for my new React app."
