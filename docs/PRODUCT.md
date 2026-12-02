# Product Specification — Antigravity Harness V2

> Product contract, capabilities, CLI surface, policy rules, and performance targets for Antigravity Harness V2.

## What Is This?

Antigravity Harness V2 is a lightweight, runtime-enforced engineering harness for AI coding agents on Node.js (`>= 22`) and TypeScript. It turns prompt-level governance into deterministic lifecycle enforcement, evidence-bound independent quality gates, crash-safe state persistence, bounded retries, scope protection, and CI verification while preserving full backward compatibility with V1 harness repositories.

## Core Capabilities

1. **Runtime State Machine (`runtime-state-machine`)**: 14-phase execution FSM separated from 4 feature statuses, exclusive `wx` workspace locking, stale-lock recovery, atomic JSON writes, and single-active-feature concurrency enforcement.
2. **Trustworthy Quality Gate (`quality-gate-enforcement`)**: Machine-readable `EvaluationRecord` (`schemaVersion: "2.0.0"`), SHA-256 source snapshot binding, strict `evaluations/` symlink/traversal containment, immutable per-iteration artifacts, and Maker self-approval rejection.
3. **Antigravity Runtime Adapter (`antigravity-runtime-adapter`)**: Explicit capability detection (`programmatic`, `agent_assisted`, `manual_fresh_session`), unbiased `CheckerInputPacket` handoff, timeout/`AbortSignal` handling, and honest fresh-session fallback without fabricating SDKs.
4. **Retry, Recovery & Resume (`runtime-recovery`)**: Configurable retry budgets (`maxIterations`, `maxSelfVerifyRetries`, `maxInfraRetries`), pre/post checkpoints, duplicate-verdict prevention (`appliedVerdictKeys`), and idempotent torn-write crash recovery (`harness recover`).
5. **Safe Bootstrap (`safe-bootstrap`)**: Read-only default `init.sh` separated from lockfile-pinned `init.sh --setup` (`npm ci`), fail-closed mandatory `check`/`test` checks, JSON object validation, and 1-to-1 Node runtime parity (`harness bootstrap`).
6. **Context & Scope Management (`context-planning-management`)**: Dependency-aware eligibility selection, mandatory `plans/<feature-id>.md` readiness gate, progressive-disclosure `.harness/context-manifest.json`, fail-closed UTF-8 git diff scope checking (`harness scope-check`), and human-only `harness scope-approve`.
7. **Observability & Audit Trail (`runtime-observability`)**: Redacted append-only JSONL run events (`.harness/events/`), command execution recording, timeline reconstruction (`harness events`), and completed-log archival (`.harness/archive/events/`).
8. **End-to-End Lifecycle Testing (`lifecycle-e2e-testing`)**: 20 isolated behavioral scenarios (`npm run test:e2e`) covering happy, failure, timeout, security, and recovery paths, cleanly separated from archived real Antigravity subagent runs ([docs/E2E-VERIFICATION.md](E2E-VERIFICATION.md)).
9. **CI & Final Enforcement (`ci-quality-enforcement`)**: Cross-platform GitHub Actions workflow (`.github/workflows/harness-ci.yml`), portable `tools/ci-verify.sh` (`--static`, `--state`, full pipeline), and honest manual branch protection documentation ([docs/CI-ENFORCEMENT.md](CI-ENFORCEMENT.md)).
10. **Self-Audit & Documentation (`harness-v2-final-audit`)**: Contradiction-free operating docs, `README.md`, V2 Maker/Checker prompts, updated `skills/harness-creator/SKILL.md`, and fresh-project scaffold verification.
11. **Reusable Packaging & CLI Scaffolder (`cli-scaffold-packaging`)**: `npm install -D github:hanrytran12/antigravity-harness` packaging (`prepare`, `files`) and `harness scaffold [dir] [--name <p>] [--force]` for non-destructive consumer adoption.

## User Interface (CLI Surface)

- **Entrypoint**: `node dist/src/cli/index.js <command>`, `npm run harness -- <command>`, or `npx harness <command>` in consumer projects.
- **Commands (17)**: `status`, `start`, `transition`, `submit`, `snapshot`, `capabilities`, `handoff`, `gate`, `resume`, `recover`, `bootstrap`, `context`, `scope-check`, `scope-approve`, `events`, `scaffold`, `verify`.
- **Output Contract**: Every command supports `--json` returning `{ ok: true, data }` (exit `0`) or structured `{ ok: false, code, message, details? }` (exit `1`) with 23 typed `HarnessErrorCode` values (`src/shared/errors.ts`).
- **Ergonomics**: Strict per-command flag allowlisting prevents silent flag typos or cross-command misuse.

## Engineering Constraints & 200-Line Policy Refinement

- **Stack**: TypeScript (`"strict": true`) on Node.js `>= 22`, ESM, zero runtime npm dependencies.
- **Code Style**: Named exports only, `kebab-case` file names, zero unjustified `any`, pure LF endings, `100755` executable mode on `.sh` scripts.
- **200-Line Policy (Refined for V2)**:
  - **Strictly enforced (`< 200` lines)**: All `src/**/*.ts`, `tests/**/*.ts`, `init.sh`, `tools/*.sh`, `.github/workflows/*.yml`, and human-facing instruction/spec docs (`AGENTS.md`, `ANTIGRAVITY.md`, `README.md`, `docs/*.md`, `maker-prompt.md`, `checker-prompt.md`, `evaluator-rubric.md`, `quality-document.md`, `clean-state-checklist.md`, `progress.md`, `session-handoff.md`, `loop-state.md`, `skills/*/SKILL.md`).
  - **Intentionally exempt**: Machine-readable state catalogs (`feature_list.json`, `.harness/*.json`, `.harness/events/*.jsonl`), immutable per-iteration audit artifacts under `evaluations/`, and archived logs/ledgers under `.harness/archive/`. Truncating machine-readable state or historical audit records would destroy correctness and traceability.
- **Scope & Quality Gate**: One feature per run; Maker cannot authorize `"pass"` through runtime interfaces; independent Evaluator approval through `harness gate` is mandatory.
- **Security**: No committed credentials, secret redaction in logs, symlink/traversal containment across `evaluations/`, `plans/`, and `.harness/events/`, and no unapproved remote pushes or settings changes.

## Performance Targets

| Metric | Target | Observed / Measurement Method |
|--------|--------|-------------------------------|
| CLI cold invocation (`status`/`verify`) | `< 500 ms` | Direct `node dist/src/cli/index.js verify --json` |
| Snapshot hashing (~100 files) | `< 300 ms` | `node dist/src/cli/index.js snapshot --json` |
| Type-check & build (`npm run check && npm run build`) | `< 10 s` | `tsc --noEmit && tsc` |
| Full E2E suite (`npm run test:e2e`, 20 scenarios) | `< 30 s` | `node --test "dist/tests/e2e-*.test.js"` (~6–10 s on Windows) |
| Full test suite (`npm test`, unit + E2E + CI + scaffold) | `< 90 s` | `npm test` (~55–65 s on Windows; faster on Linux) |
| Full CI pipeline (`bash tools/ci-verify.sh .`) | `< 15 min` | Enforced by `timeout-minutes: 15` in `.github/workflows/harness-ci.yml` |
