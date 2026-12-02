# Evaluation Report — cli-scaffold-packaging (Iteration 1)

## 1. Runtime Binding & Verdict

- **Feature ID**: `cli-scaffold-packaging` (`Reusable Packaging & CLI Project Scaffolder`)
- **Run ID**: `run-20261202171543-ee9e62dc`
- **Iteration**: `1` (`cli-scaffold-packaging-iter-1`)
- **Evaluated By**: `evaluator` (independent fresh-context V2 Checker)
- **Evaluated At**: `2026-12-02T17:56:04.209Z` (`2026-12-03T00:56:04+07:00`)
- **Snapshot Hash**: `sha256:4270d77485d5a6d1eeb2ebf14c0a57afeadaaafeeb4a9f5229fb52b08bd856cf` (`100` files, verified pre- and post-verification invariant)
- **Git HEAD**: `e6a67fcab1081c02655950be943711d0b602f382` (branch `feat/cli-scaffold-packaging`)
- **Machine-Readable Record**: `evaluations/evaluation-record-cli-scaffold-packaging-iter-1.json`
- **Verdict**: **FAIL** (Overall Avg: `4.44 / 5.00`, Min Score: `2 / 5` on Criterion 5 Verification Mechanisms `< 3`, Evidence Quality: `5 / 5` `SPECIFIC`; **2 blocking issues**, **1 Automatic FAIL condition (#5 Silent verification bypass)**)

---

## 2. Independent Verification Commands

| Command | Exit | Status | Mandatory | Observed Summary |
|---------|------|--------|-----------|------------------|
| `node dist/src/cli/index.js snapshot --json` | 0 | PASS | Yes | `snapshotHash: sha256:4270d77485d5a6d1eeb2ebf14c0a57afeadaaafeeb4a9f5229fb52b08bd856cf`, `fileCount: 100`, `gitHead: e6a67fcab1081c02655950be943711d0b602f382` (verbatim match) |
| `git rev-parse HEAD` | 0 | PASS | Yes | `e6a67fcab1081c02655950be943711d0b602f382` on branch `feat/cli-scaffold-packaging` |
| `node dist/src/cli/index.js verify --json` | 0 | PASS | Yes | `valid: true`, `issues: []`, `activeFeatureId: cli-scaffold-packaging`, `activePhase: awaiting_review`, `pending: 0, pending-review: 1, failed: 0, pass: 13` |
| `node dist/src/cli/index.js scope-check --json` | 0 | PASS | Yes | `inScope: true`, `hasDeclaredScope: true`, `checkedFiles: 21`, `violations: []` |
| `npm run check` | 0 | PASS | Yes | `tsc --noEmit` exited 0 with zero errors |
| `npm run build` | 0 | PASS | Yes | `tsc` compiled cleanly to `dist/` with exit code 0 |
| `npm test` | 0 | PASS | Yes | `tests 84 | suites 24 | pass 84 | fail 0` (including `ProjectScaffolderAndPackaging` 4/4, `HarnessV2ScaffoldAndDocsAudit` 3/3, `CIQualityEnforcement` 5/5) |
| `npm run test:e2e` | 0 | PASS | Yes | `tests 20 | suites 4 | pass 20 | fail 0` across 4 suites |
| `bash -n init.sh tools/audit-harness.sh tools/test-init.sh tools/test-audit-harness.sh tools/ci-verify.sh` | 0 | PASS | Yes | All 5 shell scripts syntax-valid (`SHELL_SYNTAX_OK`) |
| `bash init.sh` | 0 | PASS | Yes | `Passed: 27 | Failed: 0 | Skipped: 1 | N/A: 0` (read-only verification) |
| `node dist/src/cli/index.js bootstrap --verify-only --json` | 0 | PASS | Yes | `ok: true, mode: verify, pass: 27, fail: 0, skip: 1, na: 0` (exact parity with `init.sh`) |
| `bash tools/audit-harness.sh .` | 0 | PASS | Yes | `Passed: 35 | Failed: 0` (all 6 subsystems verified) |
| `bash tools/test-init.sh` | 0 | PASS | Yes | `Passed: 30 | Failed: 0` |
| `bash tools/test-audit-harness.sh` | 0 | PASS | Yes | `Passed: 19 | Failed: 0` |
| `bash tools/ci-verify.sh --static .` | 0 | PASS | Yes | `Passed: 18 | Failed: 0` |
| `bash tools/ci-verify.sh --state .` | 0 | PASS | Yes | `Passed: 2 | Failed: 0` |

### Static Hygiene & Architecture Audit (Independent)
- **Files scanned**: `155` total (`105` non-exempt, `64` TS files, `38` `src/` modules, `87` non-exempt `.ts`/`.sh`/human-doc/`.yml` files).
- **200-line policy**: `0` non-exempt files `>= 200` lines (max: `195` lines in `src/runtime/recovery-coordinator.ts` and `tests/scaffold-verification.test.ts`; new/modified files: `scaffold-helpers.ts` 149, `scaffold-templates.ts` 87, `project-scaffolder.ts` 145, `tests/project-scaffolder.test.ts` 192, `tools/ci-verify.sh` 183, `src/cli/index.ts` 137, `src/cli/commands.ts` 117, `src/cli/query-commands.ts` 120, `README.md` 106, `docs/ARCHITECTURE.md` 92, `docs/PRODUCT.md` 49, `skills/harness-creator/SKILL.md` 42).
- **Line endings & modes**: `0` CRLF files across all 155 files; `100755` git index mode on all 5 `.sh` scripts.
- **TypeScript & layering**: `0` `any`, `0` default exports, `0` circular imports, `0` layer violations (`cli -> runtime -> adapters -> domain -> shared`).

---

## 3. Independent Adversarial & Security Probes (Isolated Temp Dirs)

1. **Probe 1 (`npm pack` tarball & CLI binary audit) — PASS**: Packed `antigravity-harness-2.0.0.tgz` (`126` files); includes `dist/src/cli/index.js` (`#!/usr/bin/env node`, `0` CR), `dist/src/domain/evaluation-schema.d.ts`, and all 10 template assets; `0` leaked files from `tests/`, `dist/tests/`, `evaluations/`, `.harness/`, `plans/`, `src/`, `docs/`, or `tools/test-*.sh`.
2. **Probe 11 (Clean-source `npm pack` with `prepare` enabled, `dist/` deleted) — PASS**: Confirmed `prepare: "npm run build"` runs `tsc`, produces `dist/src/cli/index.js` and `dist/src/domain/evaluation-schema.d.ts`, and packs `126` files with `0` leaks.
3. **Probe 2 (Consumer repo with own `dist/src/cli/index.js` + installed `antigravity-harness`) — FAIL (BLOCKING)**:
   - Installed packed tarball into isolated consumer repo (`node_modules/antigravity-harness/dist/src/cli/index.js` present), scaffolded with `npx harness scaffold .`, created consumer's own `dist/src/cli/index.js` exiting `0`, and tampered `feature_list.json` with `status: "pass"` backed by a forged `maker`-authored `FAIL` record (`evaluations/forged.json`).
   - **Observed**: `bash tools/ci-verify.sh --state .` exited **`0`** (`[OK] harness verify passed`, `Passed: 2 | Failed: 0`) because `resolve_cli_entry()` executed the consumer's `dist/src/cli/index.js` instead of `node_modules/antigravity-harness/dist/src/cli/index.js`! Real `npx harness verify --json` exited **`1`**.
   - Conversely, on a **valid** consumer repo whose own `dist/src/cli/index.js` exits `1` on unknown `verify` args, both `bash tools/ci-verify.sh --state .` and `bash tools/ci-verify.sh .` failed (`exit 1`, stderr: `"Unknown app subcommand"`) despite `antigravity-harness` being properly installed.
4. **Probe 7 (Uninstalled consumer repo with own `dist/src/cli/index.js`) — FAIL (BLOCKING)**:
   - On a consumer repo WITHOUT `node_modules/antigravity-harness`, containing its own `dist/src/cli/index.js` (exit `0`) and a corrupted `feature_list.json` (`status: "pass"` with `evaluationRecordPath: "evaluations/missing.json"`), `bash tools/ci-verify.sh --state .` exited **`0`** (`[OK] harness verify passed`, `Passed: 2 | Failed: 0`) instead of failing closed.
5. **Probe 2B (Uninstalled consumer repo without `dist/src/cli/index.js`) — PASS**: `bash tools/ci-verify.sh --state .` failed closed (`exit 1`, `[FAIL] Built harness CLI not found`).
6. **Probe 2C (Failing optional `build` / `test:e2e` scripts in consumer repo) — PASS**: `bash tools/ci-verify.sh .` failed closed (`exit 1`, `[FAIL] npm run build`, `[FAIL] npm run test:e2e`).
7. **Probes 3A–3H (Pre-flight symlink/path containment & name validation) — PASS**: All rejected with `ERR_PATH_CONTAINMENT` and **zero partial writes** (`fileRoot`, `fileAncestor`, leaf directory conflict at `AGENTS.md`, directory conflict at `.gitignore`, symlinked `evaluations/` & `skills/`, file conflict at `.github`), plus `8/8` bad `--name` values (`-evil`, `a..b`, backtick, pipe, newline, 101-char, `@scope/a..b`, `@scope/`) rejected with `ERR_CLI_USAGE`.
8. **Probes 4 & 8 (Non-destructive adoption, `.gitignore` & `--force` edges) — PASS**: Empty `.gitignore` starts cleanly with `# Antigravity` (no leading blank lines, `0` CR); CRLF `.gitignore` with existing `evaluation-report.md` normalized to LF with no duplicate entries; `null` and malformed `package.json` handled safely with accurate warnings and basename fallback; `--force` preserved existing user reports under `evaluations/`.
9. **Probes 5, 6, 9, 10 (Scaffolded docs, PyYAML workflow & bad-pkg CI) — PASS**: All 23 scaffolded files use pure LF, `< 200` lines, `0` broken markdown links, PyYAML-valid `.github/workflows/harness-ci.yml`, `tools/ci-verify.sh --static .` passes (`12/0`), and malformed `package.json` fails full CI (`5` failed checks).

---

## 4. Rubric Scores

| # | Criterion | Score (1–5) | Justification |
|---|-----------|-------------|---------------|
| 1 | Build & Compile | **5** | `npm run check`, `npm run build`, `npm test` (84/84), `npm run test:e2e` (20/20), clean `prepare` + `files` pack (126 files, 0 leaks), strict TS, 0 `any`, 0 cycles, 0 layer violations. |
| 2 | Harness Completeness | **4** | All 6 subsystems & V2 runtime intact; `scaffold` runtime & CLI cleanly structured, except `tools/ci-verify.sh` CLI resolution collides with consumer `dist/src/cli/index.js`. |
| 3 | Documentation Quality | **4** | `README.md`, `docs/ARCHITECTURE.md`, `docs/PRODUCT.md`, `skills/harness-creator/SKILL.md`, and all 23 scaffolded files are `< 200` lines, pure LF, `17/17` CLI commands aligned, 0 broken links; minor internal-path wording nits in scaffolded `ANTIGRAVITY.md`. |
| 4 | State Management | **5** | Canonical state (`feature_list.json`, `.harness/runtime-state.json`, `.harness/context-manifest.json`, `.harness/events/`) passes `harness verify --json` cleanly; atomic pre-flight scaffolding leaves zero partial writes. |
| 5 | Verification Mechanisms | **2** | Blocking defect in `tools/ci-verify.sh` `resolve_cli_entry()` causes silent PASS-integrity bypass (`exit 0` on forged/corrupt state) and valid-repo CI breakage when consumer has own `dist/src/cli/index.js` (Probes 2 & 7); missing regression tests for these paths. |
| 6 | Scope Control | **5** | Strictly scoped to `cli-scaffold-packaging`; `scope-check --json` reports `inScope: true, violations: []` across all 21 changed files. |
| 7 | Session Lifecycle | **5** | Clean `start -> implementing -> self_verifying -> submit -> handoff` lifecycle; invariant `snapshotHash` and `gitHead`. |
| 8 | Maker-Checker Loop Effectiveness | **5** | Fresh-context Evaluator isolation, unbiased handoff packet, no Maker self-approval, clean `evaluation-request.md` and `loop-state.md`. |
| 9 | Evidence Quality | **5** | **SPECIFIC**: Exact file paths, verified line counts, exact test names (5/5 verbatim), verbatim `snapshotHash`/`gitHead`, and all reported command outputs reproduced. |

- **Average Score**: `40 / 9 = 4.44 / 5.00`
- **Minimum Score**: `2` (`verificationMechanisms < 3` — fails Pass Gate)
- **Evidence Quality**: `5 / 5` (`SPECIFIC`)
- **Automatic FAIL Triggered**: **Yes** — Automatic FAIL Condition #5 (*Silent verification bypass*).

---

## 5. Issues

### Blocking Issues (Must Fix Before PASS)
1. **`tools/ci-verify.sh` L37–42 (`resolve_cli_entry()`): consumer CLI collision causes silent verification bypass (Auto-FAIL #5) and valid-repo CI failure**:
   - Currently checks `$TARGET_DIR/dist/src/cli/index.js` *before* `$TARGET_DIR/node_modules/antigravity-harness/dist/src/cli/index.js`, and falls back to arbitrary `$TARGET_DIR/dist/src/cli/index.js` or `$HARNESS_ROOT/dist/src/cli/index.js` without checking whether that directory actually contains the compiled `antigravity-harness` runtime.
   - **Impact (proven in Probes 2 & 7)**: Any consumer project that compiles its own `src/cli/index.ts` -> `dist/src/cli/index.js` executes its own app CLI instead of `antigravity-harness`: (a) when the consumer CLI exits `0`, `bash tools/ci-verify.sh --state .` silently exits `0` (`[OK] harness verify passed`) even on a forged `maker`-authored `FAIL` record or missing `evaluationRecordPath` (both installed and uninstalled); (b) when the consumer CLI exits `1`, valid consumer repos fail `ci-verify.sh --state .` and `ci-verify.sh .` despite having `antigravity-harness` installed.
   - **Required fix**: Check `$TARGET_DIR/node_modules/antigravity-harness/dist/src/cli/index.js` (and optionally `$HARNESS_ROOT/node_modules/antigravity-harness/dist/src/cli/index.js`) **first**; only accept `$TARGET_DIR/dist/src/cli/index.js` or `$HARNESS_ROOT/dist/src/cli/index.js` when harness-runtime identity is confirmed (e.g., `dist/src/runtime/state-machine.js` and/or `package.json` `"name": "antigravity-harness"`), while preserving `antigravity-harness` self-testing and `tests/ci-workflow.test.ts` external-target invocations.
2. **Missing regression test coverage for consumer `tools/ci-verify.sh` collision & fail-closed edge cases (`tests/project-scaffolder.test.ts`)**:
   - Add automated tests verifying: (a) an installed consumer repo with its own `dist/src/cli/index.js` passes `tools/ci-verify.sh .` when valid (resolving `node_modules/antigravity-harness`) and **fails** `tools/ci-verify.sh --state .` on a forged/unauthorized PASS even when the consumer's `dist/src/cli/index.js` exits `0`; (b) an uninstalled consumer repo (including one with its own `dist/src/cli/index.js`) fails closed in `tools/ci-verify.sh --state .`; and (c) failing consumer `build`/`test:e2e` scripts fail `tools/ci-verify.sh .`. (Split into a second test file if needed to stay strictly `< 200` lines.)

### Non-Blocking Observations (Optional Polish)
1. **Scaffolded `ANTIGRAVITY.md` & `skills/harness-creator/SKILL.md` minor internal references**: Consumer-adapted `ANTIGRAVITY.md` L17 (`src/adapters/`) and L66 (`src/domain/`, `src/runtime/`) still mention internal harness source paths; verbatim `SKILL.md` L32 lists `docs/CI-ENFORCEMENT.md` in its manual-fallback section. No broken markdown links; minor wording polish optional.
2. **Hoisted `node_modules` support in `tools/ci-verify.sh`**: Resolving `antigravity-harness/dist/src/cli/index.js` via Node module resolution from `$TARGET_DIR` (after direct `node_modules/antigravity-harness/...`) would also support npm/pnpm monorepo workspaces cleanly.
3. **Windows consumer `.sh` commit-mode tip**: Adding a brief reminder in `project-scaffolder.ts` `nextSteps` (or referencing `ANTIGRAVITY.md` L55) to run `git update-index --chmod=+x init.sh tools/audit-harness.sh tools/ci-verify.sh` on Windows before pushing to Linux CI would improve consumer DX.
4. **Post-PASS Step 9 reminder (`quality-document.md`)**: `tests/scaffold-verification.test.ts` L184–192 asserts score-row parity in `quality-document.md` for every passing `evaluation-record-*.json`. After Iteration 2 passes, remember to add the `cli-scaffold-packaging` row to `quality-document.md` (already in `plans/cli-scaffold-packaging.md`) before final verification/commit.
5. **Line-count headroom**: `tests/project-scaffolder.test.ts` (`192` lines) and `tests/scaffold-verification.test.ts` (`195` lines) are close to the `< 200`-line limit; keep `< 200` lines when adding Iteration 2 regression tests.
