# CI Quality Enforcement & Branch Protection Guide

> Feature 9 (`ci-quality-enforcement`) — Repository-level automated verification via GitHub Actions and `tools/ci-verify.sh`.

## 1. Automated CI Workflow (`.github/workflows/harness-ci.yml`)

Triggered on every `push` to `main`, every `pull_request` targeting `main`, and manual `workflow_dispatch`.
Runs on a two-OS matrix (`ubuntu-latest` and `windows-latest`, `shell: bash`) with least-privilege `permissions: contents: read`, lockfile-pinned `npm ci`, `timeout-minutes: 15`, and zero `continue-on-error: true` bypasses.

### Enforced Mandatory Gates

| Gate | Command(s) | What Fails CI |
|------|-----------|---------------|
| Dependency integrity | `npm ci` | Lockfile drift or missing `package-lock.json` |
| Shell syntax & LF hygiene | `bash tools/ci-verify.sh --static .` | Bash syntax error (`bash -n`), CRLF endings in `.sh`/`.ts`/workflow YAML, missing workflow, or `continue-on-error: true` |
| Type-check & build | `npm run check && npm run build` | TypeScript strict-mode compilation errors |
| Unit & E2E suites | `npm test && npm run test:e2e` | Any failing unit test or any failure across the 20 E2E behavioral scenarios |
| Read-only bootstrap | `bash init.sh && node dist/src/cli/index.js bootstrap --verify-only --json` | Missing harness files, invalid JSON, missing/placeholder `check`/`test` scripts, non-executable scripts |
| Shell harness tests | `bash tools/test-init.sh && bash tools/test-audit-harness.sh` | Regression in `init.sh` or `tools/audit-harness.sh` |
| Structural & state integrity | `bash tools/ci-verify.sh --state .` | Failed 6-subsystem audit, schema corruption, stale lock, inconsistent active run, manual/unauthorized `status: "pass"`, missing report, or mismatched/forged V2 evaluation record |

Run the entire CI pipeline locally from the repository root with:

```bash
bash tools/ci-verify.sh .
```

## 2. Trust Boundary & Honest Scope

- **Local execution**: When Maker and Checker operate under the same local OS account and filesystem, runtime state guards and quality gates are deterministic engineering guardrails, not cryptographic isolation.
- **CI enforcement**: Executing the workflow on GitHub-hosted runners independently validates every pushed branch and pull request in a clean environment isolated from local Maker state.
- **Important disclosure**: GitHub branch protection rules and required status checks are **manual repository-administrator settings**. They have **NOT** been remotely configured, enabled, or verified by this agent, and no remote repository settings were modified.

## 3. Recommended Manual GitHub Branch Protection Settings

Configure the following rules manually under **GitHub Repository Settings -> Branches -> Branch protection rules** (or Repository Rulesets) for `main`:

1. **Branch name pattern**: `main`
2. **Require a pull request before merging**: Enabled
   - Require at least `1` approving human review before merge.
   - Dismiss stale pull request approvals when new commits are pushed.
3. **Require status checks to pass before merging**: Enabled
   - Enable **Require branches to be up to date before merging**.
   - Select both required checks from `.github/workflows/harness-ci.yml`:
     - `Harness Quality Gate (ubuntu-latest)`
     - `Harness Quality Gate (windows-latest)`
4. **Prevent history & direct-push bypasses**:
   - Do **not** allow force pushes on `main`.
   - Do **not** allow branch deletions on `main`.
   - Enable **Do not allow bypassing the above settings** (include administrators where team policy permits).
5. **Optional hardening**: Require signed commits (`git commit -S`) for stronger commit provenance.
