# Clean State Checklist

> Run this checklist before committing or ending a session.
> Every applicable item must be verified and checked before handing off to the next session.

## Build
- [x] Type-check passes (`npm run check` or equivalent) with zero errors (`tsc --noEmit`)
- [x] Project build succeeds (`npm run build` or equivalent) cleanly (`tsc`)
- [x] No unused variables, dead imports, or stray debug statements remain
- [x] All modified files follow conventions (TypeScript strict, named exports, kebab-case, < 200 lines)

## Architecture
- [x] Layer boundaries defined in `docs/ARCHITECTURE.md` are respected
- [x] No forbidden cross-layer or circular imports were introduced
- [x] Changes stay strictly scoped to the single active feature (`cli-scaffold-packaging`)

## Runtime
- [x] Application starts cleanly without uncaught errors or warnings *(N/A — generic harness template)*
- [x] Expected startup and request/action logs appear during execution *(N/A — generic harness template)*
- [x] Core features and edge cases work as specified in `docs/PRODUCT.md`

## Logging
- [x] Logs emit structured JSON matching `docs/RELIABILITY.md` *(N/A — generic harness template)*
- [x] All modified services and failure paths have meaningful log points *(N/A — generic harness template)*
- [x] No sensitive secrets, tokens, or PII appear in logs

## Data Integrity
- [x] No stale fixtures, orphaned temp files, or corrupted state remain (transient `evaluation-request.md` cleaned up)
- [x] Persistence, migrations, or state file reads/writes work reliably
- [x] `feature_list.json` is valid JSON and accurately reflects true status

## Performance
- [x] Relevant benchmarks or latency targets in `docs/PRODUCT.md` pass *(N/A — generic harness template)*
- [x] No obvious memory leaks, N+1 loops, or blocking I/O regressions

## Maker-Checker
- [x] Dedicated evaluation report exists in `evaluations/evaluation-report-<feature-id>-iter-<N>.md` and records an independent verdict of `PASS` (not overwritten)
- [x] `feature_list.json` has `status = "pass"`, `verifiedBy = "evaluator"`, and `evidencePath` pointing to the report
- [x] Specific evidence (file paths, tests, command output) is recorded in `feature_list.json`
- [x] `loop-state.md` is updated with the final iteration, report link (`Details`), and verdict

## Repository
- [x] No sensitive data (`.env`, API keys, credentials) is tracked or staged
- [x] `progress.md` is updated with session summary and decisions
- [x] `feature_list.json` is updated with verified feature state
- [x] `session-handoff.md` is updated including the Loop State section
- [x] `loop-state.md` reflects current handoff state
- [x] `git status` is clean and ready for a safe resume commit

## Scripts
- [x] `bash init.sh` runs and exits 0 (`Passed: 27 | Failed: 0 | Skipped: 1 | N/A: 0`)
- [x] `npm test` runs and exits 0 (`Passed: 86 | Failed: 0` across `25` suites, including `npm run test:e2e` `20/20`, `CIQualityEnforcement` `5/5`, `HarnessV2ScaffoldAndDocsAudit` `3/3`, `ProjectScaffolderAndPackaging` `4/4`, and `ProjectScaffolderConsumerCICollisionAndFailClosed` `2/2`)
- [x] `bash tools/test-init.sh` runs and exits 0 (`Passed: 30 | Failed: 0`)
- [x] `bash tools/audit-harness.sh .` runs and exits 0 (`Passed: 35 | Failed: 0`)
- [x] `bash tools/test-audit-harness.sh` runs and exits 0 (`Passed: 19 | Failed: 0`)
