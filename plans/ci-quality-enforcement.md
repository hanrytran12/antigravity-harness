# Feature Plan: `ci-quality-enforcement`

## Feature Metadata
- **Feature ID**: `ci-quality-enforcement`
- **Priority**: P1
- **Dependencies**: `safe-bootstrap`, `lifecycle-e2e-testing`

## Acceptance Criteria
1. GitHub Actions workflow runs init, audit, type-check, unit tests, E2E tests, and shell syntax checks.
2. Invalid harness state, unauthorized PASS, or failed mandatory tests fail CI.
3. Recommended branch protection and required status checks are documented honestly without claiming remote config.

## Planned Files
- `plans/ci-quality-enforcement.md`
- `.gitattributes`
- `.github/workflows/harness-ci.yml`
- `tools/ci-verify.sh`
- `docs/CI-ENFORCEMENT.md`
- `tests/ci-workflow.test.ts`
- `feature_list.json`
- `loop-state.md`

## Implementation Plan
1. Ensure `.gitattributes` enforces `eol=lf` on `.yml`/`.yaml` workflows alongside `.sh`, `.ts`, `.json`, `.md` for cross-platform `ubuntu-latest` and `windows-latest` CI runners.
2. Add `tools/ci-verify.sh` (executable, LF, `< 190` lines) supporting `--static`, `--state`, and full CI execution: `bash -n` shell syntax checks across all `.sh` files, pure LF validation, workflow YAML syntax & `continue-on-error` bypass checks, per-gate fail-closed `npm run check`, `npm run build`, `npm test`, `npm run test:e2e`, `bash init.sh`, `bash tools/audit-harness.sh`, `bash tools/test-init.sh`, `bash tools/test-audit-harness.sh`, `harness bootstrap --verify-only --json`, and `harness verify --json`.
3. Add `.github/workflows/harness-ci.yml` (`ubuntu-latest` + `windows-latest` matrix, least-privilege `contents: read`, lockfile-pinned `npm ci`, zero `continue-on-error`) running every mandatory CI gate step.
4. Add `docs/CI-ENFORCEMENT.md` documenting every enforced check, failure modes, trust boundary strengthening, and manual GitHub branch protection / required status check recommendations (explicitly stating remote settings are NOT configured by this agent).
5. Add `tests/ci-workflow.test.ts` validating workflow YAML structure, required steps, least privilege, lockfile-pinned install, `tools/ci-verify.sh --static` on live repo, AND negative behavioral CI gate tests proving invalid state, unauthorized PASS, forged evaluation record, shell syntax errors, CRLF scripts, and failing mandatory tests cause CI failure (non-zero exit).
