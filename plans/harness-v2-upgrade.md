# Antigravity Harness V2 Upgrade Plan

## 1. Current Architecture Assessment (Verified Baseline)
- **Repository**: `antigravity-harness` on `main` (`27a3b51`, clean working tree, 27 tracked files, 0 CRLF, max 187 lines).
- **Existing 6 Subsystems**: Instructions (`AGENTS.md`, `ANTIGRAVITY.md`, `docs/`, `skills/harness-creator/SKILL.md`), State (`feature_list.json`, `progress.md`, `session-handoff.md`, `loop-state.md`), Verification (`init.sh`, `tools/audit-harness.sh`, `tools/test-init.sh`, `tools/test-audit-harness.sh`, `clean-state-checklist.md`, `evaluator-rubric.md`, `quality-document.md`), Scope, Session Lifecycle, Maker-Checker Loop (`maker-prompt.md`, `checker-prompt.md`, `evaluations/`).
- **Verified Baseline Runs**: `init.sh` (23/0/1 PASS), `tools/audit-harness.sh .` (35/0 PASS), `tools/test-init.sh` (16/0 PASS), `tools/test-audit-harness.sh` (17/0 PASS).
- **Verified Environment**: Windows + Git Bash, Node.js `v22.16.0` (built-in `node:test`), npm `10.9.2`, npm registry reachable (`typescript`, `@types/node` available), no `README.md` or `package.json` yet.
- **Verified Antigravity Capabilities**: Native agent tools `define_subagent` / `invoke_subagent` provide fresh conversation contexts (`conversationId`) with caller-supplied `SystemPrompt` and workspace isolation modes (`inherit` | `branch` | `share`). No local Node SDK/CLI exists to spawn Antigravity subagents programmatically from inside Node.js.

## 2. Identified Gaps
1. **Prompt-Only Lifecycle**: No deterministic state machine enforces legal phase transitions, run/iteration IDs, atomic writes, or workspace locks.
2. **Metadata-Only Quality Gate**: `audit-harness.sh` checks `verifiedBy="evaluator"` and report file existence, but does not bind verdicts to a schema, run/iteration identity, source snapshot hash, or symlink/modification checks.
3. **No Platform Adapter Boundary**: Antigravity delegation, timeout, failure, and fresh-session fallback logic are prose-only.
4. **No Crash Recovery / Bounded Retries**: No checkpoints, separate retry budgets, timeout escalation, or idempotent resume across crashes.
5. **Unsafe Bootstrap**: `init.sh` runs unconditional `npm install` whenever `package.json` exists, blurs setup vs read-only verification, and skips mandatory test failures when scripts are omitted.
6. **Weak Planning & Scope Enforcement**: Feature dependencies, required acceptance criteria, active plan checks, and changed-file scope validation are unenforced by code.
7. **No Structured Runtime Observability**: No JSONL event trail, secret redaction, or archival separation from active context.
8. **No E2E Lifecycle Suite or CI**: No automated 20-scenario behavioral test suite, no GitHub Actions workflow, no `README.md`.
9. **200-Line Policy Tension**: `audit-harness.sh` applies `< 200` lines to `feature_list.json`, which blocks rich machine-readable state as features grow.

## 3. Proposed Runtime Architecture
- **Stack**: TypeScript (`strict: true`, ESM, named exports only, zero runtime npm dependencies; devDependencies limited to `typescript` and `@types/node`) on Node.js `>= 22`, compiled to `dist/`, tested with built-in `node:test`.
- **Layered Structure** (respecting `docs/ARCHITECTURE.md`, each source file strictly `< 200` lines, `kebab-case`):
  - `src/shared/`: error codes, atomic fs/lock helpers, deterministic snapshot hashing, redaction.
  - `src/domain/`: types, canonical schemas (`schemaVersion: "2.0.0"`), transition table, quality-gate rules, scope/dependency rules.
  - `src/runtime/`: state-machine controller, quality-gate evaluator, recovery/checkpoint coordinator, context/planning manager, JSONL event logger/archiver, verification runner.
  - `src/adapters/`: platform adapter interface, Antigravity capability-detecting agent-assisted adapter, mockable executor interface for tests.
  - `src/cli/`: minimal CLI (`harness status|start|transition|submit|evaluate|verify|resume|recover|plan|audit|events|bootstrap`).
  - `tests/`: unit + E2E behavioral suites using isolated temporary workspaces.

## 4. Feature Dependency Graph
```text
[1] runtime-state-machine (P0)
   ├──> [2] quality-gate-enforcement (P0)
   │       └──> [3] antigravity-runtime-adapter (P0)
   │               └──> [4] runtime-recovery (P1)
   │                       ├──> [6] context-planning-management (P1)
   │                       └──> [7] runtime-observability (P1)
   └──> [5] safe-bootstrap (P1)
[1..7] ──> [8] lifecycle-e2e-testing (P1)
[5, 8] ──> [9] ci-quality-enforcement (P1)
[1..9] ──> [10] harness-v2-final-audit (P2)
```

## 5. Canonical State Schema
- **Canonical Feature Catalog (`feature_list.json`, `schemaVersion: "2.0.0"`)**: Backward-compatible superset of v1; preserves all 3 passed features verbatim; adds `priority`, `dependencies`, `acceptanceCriteria`, `scopeGlobs`, and optional `lastRunId` / `snapshotHash` / `evaluationRecordPath`.
- **Canonical Runtime State (`.harness/runtime-state.json`, `schemaVersion: "2.0.0"`)**: Single source of truth for active run (`runId`, `activeFeatureId`, `phase`, `iteration`, `snapshotHash`, `retryBudgets`, `checkpoints`, `pendingEvaluation`, `escalation`, `updatedAt`). Persisted atomically via write-to-temp + fsync + rename.
- **Workspace Lock (`.harness/lock.json`)**: Exclusive create (`wx`) lockfile containing `{ lockId, pid, hostname, runId, featureId, acquiredAt, heartbeatAt, ttlMs }`; stale locks recovered safely only when expired or owner PID is dead.
- **Machine-Readable Evaluation Records (`evaluations/evaluation-record-<feature-id>-iter-<N>.json`)**: Paired with immutable `evaluations/evaluation-report-<feature-id>-iter-<N>.md`; binds `featureId`, `runId`, `iteration`, `snapshotHash`, `gitHead`, `verdict`, `evaluatorRole`, `commands[]`, `scores`, `automaticFailReasons[]`, and `evidenceQuality`.
- **Observability Events (`.harness/events/run-<runId>.jsonl` & `.harness/archive/`)**: Append-only structured JSONL events with secret redaction; archived separately from startup context.
- **Human Projections**: `loop-state.md`, `progress.md`, `session-handoff.md`, `quality-document.md` stay synchronized with canonical state.

## 6. Trust Model & Limitations
- **What Runtime Enforces Locally**: Deterministic transition guards, exclusive locks, atomic persistence, schema validation, path/symlink containment inside `evaluations/`, snapshot-hash binding (invalidating PASS on post-review edits), bounded retries, and separate Maker vs Checker CLI subcommands (`submit` cannot write PASS; `evaluate --role evaluator` validates an external evaluation record).
- **Honest Trust Boundary**: When Maker and Checker share one local OS account, filesystem, and Git credentials (e.g., Antigravity `workspace: "inherit"`), local runtime checks are **deterministic guardrails**, NOT cryptographic isolation—a process with unrestricted shell access can edit local files directly.
- **Stronger Enforcement Boundary**: Independent verification is materially strengthened via (a) fresh-context `invoke_subagent` (and optional `workspace: "branch"`), (b) deterministic snapshot-hash binding, and (c) CI verification in GitHub Actions (Feature 9) + documented human-configured branch protection.

## 7. Migration Strategy
- Zero destructive resets: keep all 3 existing passed features (`harness-setup`, `init-script`, `audit-script`) and all 4 existing reports in `evaluations/` untouched.
- Schema loader upgrades v1 `feature_list.json` in memory transparently while writing `schemaVersion: "2.0.0"` on save without dropping legacy fields.
- Policy refinement (documented in Feature 1 & Feature 10): enforce `< 200` lines strictly on source modules, shell scripts, and instruction docs, while exempting machine-readable state (`feature_list.json`, `.harness/*.json`, `.jsonl`) and historical evaluation artifacts so correctness is never harmed by arbitrary truncation.
- Transition to runtime-controlled Maker-Checker loop incrementally once Features 1-2 are operational.

## 8. Verification Strategy
- Every feature follows the mandatory Maker-Checker Loop with a fresh independent Evaluator via `invoke_subagent` (`checker-prompt.md`).
- Mandatory verification gates per feature: `npm run check` (`tsc --noEmit`), `npm run build`, `npm test` (unit + integration), `bash init.sh`, `bash tools/audit-harness.sh .`, `bash tools/test-init.sh`, `bash tools/test-audit-harness.sh`.
- Feature 8 adds a 20-scenario isolated E2E suite; Feature 9 wires GitHub Actions CI across all mandatory gates.

## 9. Risks & Platform Limitations
- **Windows Path & Symlink Edge Cases**: Normalize paths, check `fs.realpathSync` containment to block symlink escapes, maintain LF line endings via `.gitattributes`, avoid MSYS2 `grep` CR stripping and Windows Store `python3` stubs.
- **Agent-Layer Subagent Boundary**: Node.js cannot call Antigravity `invoke_subagent` directly; Feature 3 implements an explicit capability-detected agent-assisted protocol (generating structured handoff packets and validating returned evaluation records) plus a mockable executor for automated tests, never fabricating platform APIs.
- **No Unapproved Remote Actions**: Never push commits or modify GitHub branch protection without explicit human approval.
