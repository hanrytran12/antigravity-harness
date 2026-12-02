# Feature Plan: `safe-bootstrap`

## Feature Metadata
- **Feature ID**: `safe-bootstrap`
- **Priority**: P1
- **Dependencies**: `runtime-state-machine` (PASS)

## Acceptance Criteria
1. Default `bash init.sh [target-dir]` runs strictly read-only verification: never executes `npm install` / `npm ci` and never mutates tracked files or `package-lock.json` / `node_modules`.
2. Explicit setup mode (`bash init.sh --setup [target-dir]`) runs lockfile-based reproducible installation (`npm ci`) when dependencies are declared, failing closed if `package-lock.json` (or `npm-shrinkwrap.json`) is missing.
3. Missing or placeholder mandatory verification commands (`check`, `test`) in Node projects fail closed (`exit 1`); missing `node_modules` when dependencies are declared fails closed in default verify mode with actionable `--setup` guidance.
4. Verification outcomes explicitly distinguish `PASS`, `FAIL`, `SKIP` (optional checks like `lint`), and `N/A` (non-Node template or zero declared dependencies), reported distinctly in output and summary.
5. Runtime TypeScript module `src/runtime/bootstrap-verifier.ts` and CLI `harness bootstrap [--setup] [--json]` expose machine-readable `PASS`/`FAIL`/`SKIP`/`N/A` checks matching the same read-only and fail-closed contract.
6. Cross-platform shell compatibility (Windows Git Bash, Linux, macOS), `< 200`-line limit, `-rwxr-xr-x` executable bit, pure LF endings, and Windows/POSIX validation parity (including Node/Python drive-letter path parity) are preserved and tested.

## Planned Files
- `init.sh` (< 200 lines, LF, executable)
- `tools/test-init.sh` (< 200 lines, LF, executable — migrated with documented justification for read-only default, `--setup` `npm ci`, fail-closed mandatory `check`/`test`, and PASS/FAIL/SKIP/N/A tests)
- `tools/audit-harness.sh` & `tools/test-audit-harness.sh` (Node/Python Windows drive-letter & untrimmed-path parity fix + tests, < 200 lines)
- `src/runtime/bootstrap-helpers.ts` & `src/runtime/bootstrap-verifier.ts` (< 190 lines each)
- `src/cli/commands.ts` & `src/cli/index.ts` (add `bootstrap [--setup|--verify-only]` command with strict flag scoping)
- `tests/safe-bootstrap.test.ts` (< 190 lines)
