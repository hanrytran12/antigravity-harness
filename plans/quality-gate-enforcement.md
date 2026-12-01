# Feature Plan: `quality-gate-enforcement`

## Feature Metadata
- **Feature ID**: `quality-gate-enforcement`
- **Priority**: P0
- **Dependencies**: `runtime-state-machine` (PASS)

## Acceptance Criteria
1. Machine-readable `EvaluationRecord` schema (`schemaVersion: "2.0.0"`) binds `featureId`, `runId`, `iteration`, `iterationId`, `snapshotHash`, `reportPath`, `evaluatedBy`, `verdict`, `evidenceQuality`, 9 rubric scores, `automaticFailReasons`, and independent `commands[]`.
2. Deterministic `computeSourceSnapshot()` hashes workspace source/config/script/doc files (excluding `.git/`, `node_modules/`, `dist/`, `.harness/`, `evaluations/`, and state projections) and binds submitted work to the evaluated snapshot.
3. Strict containment (`resolveContainedEvaluationFile`) enforces that evaluation records and reports live inside `evaluations/`, are non-empty regular files, and rejects absolute paths, `..`, backslashes, drive letters, and symlink escapes.
4. Quality gate rejects missing, empty, malformed, mismatched, vague, FAIL, automatic-FAIL, skipped-mandatory-command, fabricated, and stale approvals (when reviewed source files change post-review).
5. Manual `verifiedBy: "evaluator"` without a valid bound evaluation record cannot authorize PASS through the runtime gate, and `verify` catches forged/mismatched records.
6. Existing evaluation records/reports cannot be overwritten (`wx` preservation).
7. Regression test suite covers every enforcement and rejection path.

## Trust Boundary Note
Local runtime quality-gate enforcement is a deterministic guardrail and verification layer. When Maker and Checker share the same OS user and local filesystem, it is NOT cryptographic isolation; independent verification is strengthened by fresh-context subagent isolation (`invoke_subagent`) and GitHub Actions CI enforcement (Feature 9).

## Planned Files
- `src/shared/path-guard.ts`
- `src/shared/snapshot-hash.ts`
- `src/domain/evaluation-schema.ts`
- `src/runtime/quality-gate.ts`
- `src/runtime/gate-applier.ts`
- Updates to `src/domain/transitions.ts`, `src/shared/workspace-lock.ts`, `src/runtime/run-helpers.ts`, `src/runtime/state-verifier.ts`, `src/runtime/state-machine.ts`, `src/cli/index.ts`
- `tests/quality-gate.test.ts`, `tests/quality-gate-security.test.ts`, `tests/quality-gate-retry.test.ts`
