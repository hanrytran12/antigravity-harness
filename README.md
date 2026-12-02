# Antigravity Harness V2

A deterministic, runtime-enforced Agent Harness for AI coding agents built on TypeScript/Node.js (`>= 22`, zero runtime npm dependencies). It upgrades the 6-subsystem Maker–Checker engineering harness from prose rules into an enforced lifecycle controller with atomic persistence, workspace locking, snapshot-bound quality gates, crash recovery, scope enforcement, redacted JSONL observability, 20-scenario E2E tests, and GitHub Actions CI.

## Prerequisites & Installation

- **Node.js**: `>= 22.0.0` (uses built-in `node:test`, strict TypeScript ESM)
- **Bash**: POSIX Bash on macOS/Linux, or Git Bash (`C:\Program Files\Git\bin\bash.exe`) on Windows
- **Git**: Required for fail-closed scope detection (`git status --porcelain -z`)

```bash
# 1. Explicit lockfile-pinned dependency setup + full verification
bash init.sh --setup
# (or: npm ci && npm run build)

# 2. Read-only verification (never runs npm install)
bash init.sh
bash tools/audit-harness.sh .
bash tools/ci-verify.sh .
```

## Applying Harness V2 to Another Project

Install `antigravity-harness` as a `devDependency` and scaffold the V2 governance skeleton without colliding with your app's `src/`:

```bash
npm install -D github:hanrytran12/antigravity-harness
npx harness scaffold . --name my-app
```

- **Non-destructive by default**: Preserves existing user files (`package.json`, `src/`, custom docs), merges missing harness entries into `.gitignore`, and writes `npx harness`-ready prompts, scripts (`0o755`, pure LF), and `.github/workflows/harness-ci.yml` (pass `--force` to overwrite existing scaffolded harness files).
- **Next steps**: Ensure `package.json` defines real `check` and `test` scripts, customize `docs/` and `feature_list.json`, then run `bash init.sh`, `bash tools/audit-harness.sh .`, `npx harness verify --json`, and `npx harness start initial-setup --json`.

## Configuration

| Variable / Option | Values | Purpose |
|-------------------|--------|---------|
| `ANTIGRAVITY_RUNTIME` | `"1"` | Declares Antigravity runtime platform for `harness capabilities` |
| `ANTIGRAVITY_SUBAGENT_AVAILABLE` | `"1"` | Declares agent-layer `invoke_subagent` availability (`agent_assisted` mode) |
| `ANTIGRAVITY_AGENT_TOOLS` | CSV (e.g. `invoke_subagent`) | Explicit declared agent tool list for capability detection |
| `ANTIGRAVITY_WORKSPACE_ISOLATION` | `inherit \| branch \| share \| unknown` | Declares workspace isolation mode reported by the adapter |
| `HARNESS_BASH` | Path to `bash` executable | Optional Bash binary override for cross-platform E2E/CI tests |
| `--max-iterations` / `--max-self-verify` / `--max-infra` | Integer `>= 1` (defaults `3`, `3`, `2`) | Per-run bounded retry budgets passed to `harness start` |

## CLI Contract (`npm run harness --` or `node dist/src/cli/index.js`)

All commands accept `--root <dir>` and `--json`. Unknown flags or cross-command flags fail with `ERR_CLI_USAGE`.

| Command | Role | Purpose |
|---------|------|---------|
| `status` | Any | Show canonical runtime state, lock inspection, allowed next phases, and verification summary |
| `start <feature-id> [--max-iterations N] [--max-self-verify N] [--max-infra N]` | Maker | Start one eligible feature (enforces dependencies, single active run, plan containment) |
| `transition <phase> [--reason <txt>]` | Maker | Advance active run across legal Maker phases (`planning -> implementing -> self_verifying`, `retrying -> implementing`); blocks protected phases |
| `submit [--snapshot <hash>]` | Maker | Persist `pre_submit` checkpoint, bind SHA-256 source snapshot, and transition to `awaiting_review` |
| `snapshot` | Any | Compute deterministic SHA-256 hash, file count, and `gitHead` of reviewed workspace sources |
| `capabilities` | Any | Detect platform delegation mode (`programmatic`, `agent_assisted`, or `manual_fresh_session`) |
| `handoff` | Maker | Generate unbiased `CheckerInputPacket` (zero Maker reasoning history) for `awaiting_review` |
| `gate <evaluation-record.json>` | Evaluator | Validate bound schema, snapshot hash, path containment, rubric/command gates, and apply `PASS`/`FAIL` |
| `resume` | Any | Recover stale/dead-PID/expired-TTL workspace lock and inspect resumable run state |
| `recover` | Any | Idempotently reconcile crashes before/after Checker invocation and torn PASS/FAIL/submit writes |
| `bootstrap [--setup\|--verify-only]` | Any | Runtime equivalent of `init.sh` (read-only verification or explicit lockfile `npm ci` setup) |
| `context [--persist]` | Any | Build progressive-disclosure startup manifest (`.harness/context-manifest.json`) |
| `scope-check [--files a,b]` | Any | Verify changed workspace files match `plans/<feature-id>.md` & approved scope globs |
| `scope-approve --file <p> --reason <t>` | Human | Record explicit human approval for scope expansion (Maker/runtime self-approval rejected) |
| `events [--run <id>] [--archive]` | Any | Reconstruct redacted run timeline or archive completed JSONL logs to `.harness/archive/events/` |
| `scaffold [dir] [--name <p>] [--force]` | Any | Scaffold Harness V2 governance files, scripts, and CI workflow into a new or existing project |
| `verify` | Any | Validate `feature_list.json`, `.harness/runtime-state.json`, lock health, and bound PASS records |

## Execution Workflow (Maker–Checker Lifecycle)

1. **Bootstrap & Context**: Run `bash init.sh` and `harness context --persist --json`.
2. **Start & Plan**: Run `harness start <feature-id> --json`, write `plans/<feature-id>.md` (`## Acceptance Criteria` & `## Planned Files`), then `harness transition implementing`.
3. **Implement & Self-Verify**: Edit scoped files, run `npm run check`, `npm test`, `bash init.sh`, `bash tools/audit-harness.sh .`, `harness scope-check --json`, record evidence in `feature_list.json`, then run `harness transition self_verifying` and `harness submit --json`.
4. **Independent Review**: Generate `harness handoff --json`, write `evaluation-request.md`, update `loop-state.md`, stop editing code, and launch a fresh-context Evaluator via `invoke_subagent` (`checker-prompt.md`) — or manual fresh-session fallback if unavailable.
5. **Quality Gate**: Evaluator runs independent verification, writes immutable `evaluations/evaluation-report-<id>-iter-<N>.md` and `evaluations/evaluation-record-<id>-iter-<N>.json`, runs `harness gate <record> --json`, and updates `loop-state.md`.
6. **Retry or Handoff**: On `FAIL`, fix issues within `maxIterations` (escalates to human when exhausted). On `PASS`, update `progress.md`, `session-handoff.md`, `clean-state-checklist.md`, remove transient `evaluation-request.md`, archive logs via `harness events --archive`, and commit cleanly.

## Crash & Transaction Recovery

If a session terminates mid-run, run `harness recover --json`:
- **Stale lock**: Automatically clears expired-TTL or dead-PID `.harness/lock.json` (respecting a `2s` corrupt-write grace window).
- **Crash before Checker**: Returns `action: "invoke_checker"` without discarding uncommitted user files.
- **Crash after Checker / Torn writes**: Reconciles pending valid evaluation records and torn PASS/FAIL/submit writes idempotently using `appliedVerdictKeys` (zero duplicate verdicts).
- **Corrupt artifact**: Transitions to `recovering` (Maker locked out) and stays fail-closed until fixed or escalated.

## Extension Points

- **Platform Adapters**: Implement `PlatformAdapter` (`src/adapters/platform-adapter.ts`) or inject a custom `CheckerExecutor` into `AntigravityRuntimeAdapter` for automated programmatic orchestration or testing.
- **Reusable Skills**: Add progressive-disclosure skills under `skills/<skill-name>/SKILL.md` (YAML frontmatter `name` & `description`).
- **Scope & Plans**: Customize per-feature `scopeGlobs`, `dependencies`, and `plans/<feature-id>.md` (`## Planned Files`).

## Trust Model & Known Limitations

- **Local Deterministic Guardrails (Not Cryptographic Isolation)**: When Maker and Checker run under the same local OS user, filesystem, and Git credentials, runtime checks prevent accidental shortcuts and state corruption, but cannot cryptographically stop an unrestricted shell process from editing files directly.
- **Agent-Layer Subagent Boundary**: Node.js cannot invoke Antigravity's `invoke_subagent` tool directly. `AntigravityRuntimeAdapter` operates honestly in `agent_assisted` or `manual_fresh_session` mode (never faking automation or silently substituting Maker self-evaluation).
- **CI & Branch Protection**: `.github/workflows/harness-ci.yml` independently validates every push/PR across `ubuntu-latest` and `windows-latest`. Recommended GitHub branch protection rules are documented in [docs/CI-ENFORCEMENT.md](docs/CI-ENFORCEMENT.md) and must be configured manually by a repository administrator.

## 200-Line Policy Refinement & V1 -> V2 Migration

- **200-Line Policy**: Strictly enforced (`< 200` lines) on all TypeScript source modules, test files, shell scripts, and human-facing instruction docs so modules stay composable and context stays lean. Machine-readable catalogs (`feature_list.json`, `.harness/*.json`, `.jsonl` logs), immutable `evaluations/` artifacts, and `.harness/archive/` are intentionally exempt so data integrity is never sacrificed to arbitrary truncation.
- **Migrating from V1**: Drop the V2 `src/`, `package.json`, `package-lock.json`, `tsconfig.json`, `init.sh`, `tools/audit-harness.sh`, `tools/ci-verify.sh`, and `.github/workflows/harness-ci.yml` into a V1 repo. `loadFeatureCatalog()` transparently loads V1 `feature_list.json` and `saveFeatureCatalog()` upgrades it to `schemaVersion: "2.0.0"` on write while preserving all previously `pass` features and legacy reports without resetting history. Run `npm ci && npm run build && bash init.sh && harness verify --json` to activate V2.

## Reference Documentation

- [AGENTS.md](AGENTS.md) · [ANTIGRAVITY.md](ANTIGRAVITY.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/PRODUCT.md](docs/PRODUCT.md) · [docs/RELIABILITY.md](docs/RELIABILITY.md)
- [docs/E2E-VERIFICATION.md](docs/E2E-VERIFICATION.md) · [docs/CI-ENFORCEMENT.md](docs/CI-ENFORCEMENT.md) · [plans/harness-v2-upgrade.md](plans/harness-v2-upgrade.md)
