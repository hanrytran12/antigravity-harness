# Feature Plan: `antigravity-runtime-adapter`

## Feature Metadata
- **Feature ID**: `antigravity-runtime-adapter`
- **Priority**: P0
- **Dependencies**: `runtime-state-machine` (PASS), `quality-gate-enforcement` (PASS)

## Acceptance Criteria
1. Platform capabilities are explicitly detected or configured (`programmatic`, `agent_assisted`, `manual_fresh_session`) without fabricating Antigravity SDKs, APIs, or invocation results.
2. Checker input packet includes only required evaluation files, `checker-prompt.md`, run/iteration/snapshot binding, and explicitly excludes Maker reasoning history (`freshContextRequired: true`, `makerHistoryIncluded: false`).
3. Checker invocation handles unavailable executors, execution failures, missing/empty/escaping evaluation outputs, and timeouts (`AbortController`) observably and never silently falls back to Maker self-evaluation.
4. Unavailable programmatic automation returns explicit `fallback_required` instructions (never reported as completed).
5. Adapter behavior is thoroughly verified via deterministic mock `CheckerExecutor` tests and CLI `capabilities` / `handoff` commands.

## Honest Platform Boundary
Inside Google Antigravity, `define_subagent` / `invoke_subagent` exist at the **agent tool surface**, not as a local Node.js SDK or CLI binary. Accordingly, `AntigravityRuntimeAdapter` supports:
- `programmatic` mode only when an explicit `CheckerExecutor` implementation is provided (e.g., tests or a real host bridge);
- `agent_assisted` mode when host env/config declares native `invoke_subagent` availability (produces a clean `CheckerInputPacket` for the agent layer to pass to `invoke_subagent`, then validates returned artifacts via Quality Gate);
- `manual_fresh_session` fallback when neither programmatic nor agent-layer subagent delegation is available.

## Planned Files
- `src/adapters/platform-adapter.ts`
- `src/adapters/capability-detector.ts`
- `src/adapters/antigravity-adapter.ts`
- `src/shared/path-guard.ts` (POSIX `ENOTDIR` handling in `lstatOrNull`)
- `src/cli/index.ts` (add `capabilities` and `handoff` commands)
- `tests/antigravity-adapter.test.ts`, `tests/antigravity-adapter-edge.test.ts`
