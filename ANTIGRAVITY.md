# ANTIGRAVITY.md — Antigravity + Neon Guidelines

> Platform-specific operating guide for running this harness in Google Antigravity (Desktop App, IDE, or `agy` CLI) with the Neon model.

## Invoking the Neon Model

- **Antigravity App / IDE**: Open **Settings -> Model Selection** (or the model picker in the chat canvas) and select **Gemini Neon** before starting a Maker or Checker session.
- **Antigravity CLI (`agy`)**: Configure the default model in `~/.gemini/antigravity-cli/settings.json` or select Neon inside the interactive TUI before running a session.
- **Consistency**: Use Neon for both Maker and Checker unless you intentionally pair a different reasoning tier for independent review. Always record the active role (`generator` vs `evaluator`) in `loop-state.md`.

## How Antigravity Reads Skills

Antigravity uses **progressive disclosure** for skills so the context window stays lean:

- Skills live in `skills/<skill-name>/SKILL.md` (and workspace-scoped custom skills may also be placed in `.agents/skills/<skill-name>/SKILL.md` or registered via `skills.json`).
- Every `SKILL.md` starts with YAML frontmatter containing `name` and `description`.
- At session start, Antigravity reads only skill names and descriptions. The full `SKILL.md` instructions are loaded on demand when the task matches the skill.
- This repository ships `skills/harness-creator/SKILL.md` for scaffolding new project harnesses.

## Spawning the Evaluator Agent (Maker-Checker Isolation)

Independent verification requires separating the Maker context from the Checker context:

### Option A: Subagent Delegation (Preferred)

**Automated Execution (Required):** When spawning the Evaluator, the Generator MUST use the native Antigravity `invoke_subagent` tool. The subagent MUST be initiated with `checker-prompt.md` as its instructions and MUST NOT share the Generator's conversation history (to ensure independent evaluation). The Generator must wait for the subagent to write `evaluations/evaluation-report-<feature-id>-iter-<N>.md` before proceeding.

When subagent tools are available (`define_subagent` / `invoke_subagent` or Antigravity subagent workflows):

1. Maker completes implementation, sets `status = "pending-review"` in `feature_list.json`, writes `evaluation-request.md`, updates `loop-state.md`, and stops editing code.
2. Launch an independent Evaluator subagent with `checker-prompt.md` as its instructions and a fresh conversation context.
3. Pass only the required inputs (`evaluation-request.md`, `feature_list.json`, `evaluator-rubric.md`, `clean-state-checklist.md`, `docs/`). Do not bias the subagent with Maker rationale.
4. Wait for the Evaluator subagent to run commands independently, write `evaluations/evaluation-report-<feature-id>-iter-<N>.md`, and update `feature_list.json` and `loop-state.md`.

### Option B: Sequential Loop (Fallback)

Only if `invoke_subagent` is disabled or unavailable in the current surface:

1. Maker finishes step 5 in `AGENTS.md` (before subagent invocation) and explicitly stops editing code.
2. Start a **new conversation** (fresh context) in Antigravity, attach `checker-prompt.md` and `evaluation-request.md`, and run the Evaluator pass.
3. Return to the Maker conversation (or open a fresh Maker session) to read `evaluations/evaluation-report-<feature-id>-iter-<N>.md` and either fix issues (`FAIL`) or complete handoff (`PASS`).

## Antigravity-Specific Constraints

- **Permission & Sandbox Policies**: Respect the configured tool execution policy (`request-review`, `proceed-in-sandbox`, `always-proceed`) and workspace file boundaries. Never bypass sandbox checks or permission prompts.
- **Evaluator Edit Scope**: During Checker runs, never modify application code. Only write `evaluations/evaluation-report-<feature-id>-iter-<N>.md`, `feature_list.json` (verdict/status/evidencePath fields), and `loop-state.md`.
- **Context Discipline**: Follow progressive disclosure—read `AGENTS.md` first, then load linked docs and skills only as needed. Keep every file under 200 lines.
- **No Unverified Claims**: Always paste real command output excerpts into `feature_list.json` and `evaluations/evaluation-report-<feature-id>-iter-<N>.md`.

## Running Commands (`bash`, `npm`)

- **macOS / Linux**: Run scripts directly via `bash init.sh`, `bash tools/audit-harness.sh .`, `npm run check`, and `npm test`.
- **Windows (PowerShell / Antigravity Terminal)**:
  - Prefer Git Bash (`"C:\Program Files\Git\bin\bash.exe" init.sh`) or WSL Bash if Ubuntu/WSL is active.
  - Keep all `.sh` files saved with **LF** line endings (never CRLF) so Bash parses them cleanly across platforms.
  - Run `npm` commands directly in PowerShell or Git Bash once a project `package.json` is added.

## Differences from Claude Code and Codex

| Area | Antigravity + Neon | Claude Code | Codex |
|------|--------------------|-------------|-------|
| Primary rule file | `AGENTS.md` / `GEMINI.md` (hierarchical) | `CLAUDE.md` | `AGENTS.md` |
| Skills format | `skills/<name>/SKILL.md` (progressive) | `.claude/skills/` / slash commands | `skills/` / prompt templates |
| Subagent isolation | Native subagents & swarms (`define_subagent` / `invoke_subagent`) | Task subagents | Thread / sandbox tasks |
| Surfaces | Desktop App, IDE, `agy` CLI, Python SDK | Terminal CLI / IDE ext | Cloud sandbox / CLI |
| Permissions | Global + per-project sandbox & command allowlists | Tool allowlists | Approval modes |

When porting this harness to another agent, keep `AGENTS.md` and the Maker-Checker files unchanged and replace only this platform adapter file.
