# Clean State Checklist

> Run this checklist before committing or ending a session.
> Every applicable item must be verified and checked before handing off to the next session.

## Build
- [ ] Type-check passes (`npm run check` or equivalent) with zero errors
- [ ] Project build succeeds (`npm run build` or equivalent) cleanly
- [ ] No unused variables, dead imports, or stray debug statements remain
- [ ] All modified files follow conventions (TypeScript strict, named exports, kebab-case, < 200 lines)

## Architecture
- [ ] Layer boundaries defined in `docs/ARCHITECTURE.md` are respected
- [ ] No forbidden cross-layer or circular imports were introduced
- [ ] Changes stay strictly scoped to the single active feature

## Runtime
- [ ] Application starts cleanly without uncaught errors or warnings
- [ ] Expected startup and request/action logs appear during execution
- [ ] Core features and edge cases work as specified in `docs/PRODUCT.md`

## Logging
- [ ] Logs emit structured JSON matching `docs/RELIABILITY.md`
- [ ] All modified services and failure paths have meaningful log points
- [ ] No sensitive secrets, tokens, or PII appear in logs

## Data Integrity
- [ ] No stale fixtures, orphaned temp files, or corrupted state remain
- [ ] Persistence, migrations, or state file reads/writes work reliably
- [ ] `feature_list.json` is valid JSON and accurately reflects true status

## Performance
- [ ] Relevant benchmarks or latency targets in `docs/PRODUCT.md` pass
- [ ] No obvious memory leaks, N+1 loops, or blocking I/O regressions

## Maker-Checker
- [ ] `evaluation-report.md` exists and records an independent verdict of `PASS`
- [ ] `feature_list.json` has `status = "pass"` and `verifiedBy = "evaluator"`
- [ ] Specific evidence (file paths, tests, command output) is recorded in `feature_list.json`
- [ ] `loop-state.md` is updated with the final iteration and verdict

## Repository
- [ ] No sensitive data (`.env`, API keys, credentials) is tracked or staged
- [ ] `progress.md` is updated with session summary and decisions
- [ ] `feature_list.json` is updated with verified feature state
- [ ] `session-handoff.md` is updated including the Loop State section
- [ ] `loop-state.md` reflects current handoff state
- [ ] `git status` is clean and ready for a safe resume commit

## Scripts
- [ ] `bash init.sh` runs and exits 0
- [ ] `bash tools/audit-harness.sh .` runs and exits 0
