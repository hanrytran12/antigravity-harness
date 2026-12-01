import {
  assertLegalFeatureStatusTransition,
  assertLegalPhaseTransition
} from "../domain/transitions.js";
import type { ActiveRunState, FeatureCatalog, RuntimeState } from "../domain/types.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath } from "../shared/path-guard.js";
import { evaluateQualityGate, type QualityGateOutcome } from "./quality-gate.js";
import { buildTransitionedRun, findFeatureOrThrow, requireActiveRun } from "./run-helpers.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog, saveRuntimeState } from "./state-store.js";

export interface ApplyGateResult {
  readonly outcome: QualityGateOutcome;
  readonly featureStatus: "pass" | "failed";
  readonly finalPhase: "completed" | "retrying" | "escalated";
}

export function applyQualityGateVerdict(
  repoRoot: string,
  recordRelativePath: string,
  nowIso: string,
  options: { readonly checkLiveSnapshot?: boolean } = {}
): ApplyGateResult {
  const catalog: FeatureCatalog = loadFeatureCatalog(repoRoot);
  const state: RuntimeState = loadRuntimeState(repoRoot);
  const active: ActiveRunState = requireActiveRun(state);
  const feature = findFeatureOrThrow(catalog.features, active.featureId);

  if (active.phase !== "awaiting_review" && active.phase !== "under_review") {
    throw new HarnessError(
      "ERR_ILLEGAL_TRANSITION",
      `Quality gate requires phase 'awaiting_review' or 'under_review', got '${active.phase}'`,
      { phase: active.phase }
    );
  }
  if (!active.snapshotHash) {
    throw new HarnessError(
      "ERR_SNAPSHOT_STALE",
      `Active run '${active.runId}' has no bound snapshotHash; cannot run quality gate`
    );
  }

  let cursor = active;
  if (cursor.phase === "awaiting_review") {
    assertLegalPhaseTransition(cursor.phase, "under_review", "evaluator");
    cursor = buildTransitionedRun(cursor, "under_review", "evaluator", "evaluator started review", nowIso);
  }
  assertLegalPhaseTransition(cursor.phase, "quality_gate", "evaluator");
  cursor = buildTransitionedRun(cursor, "quality_gate", "evaluator", "evaluating report against quality gate", nowIso);

  const cleanRecordPath = assertSafeRelativePath(recordRelativePath, "evaluations");
  const outcome = evaluateQualityGate(repoRoot, cleanRecordPath, {
    featureId: active.featureId,
    runId: active.runId,
    iteration: active.iteration,
    iterationId: active.iterationId,
    expectedSnapshotHash: active.snapshotHash,
    checkLiveSnapshot: options.checkLiveSnapshot
  });
  const cleanReportPath = assertSafeRelativePath(outcome.record.reportPath, "evaluations");

  if (outcome.authorized && outcome.verdict === "PASS") {
    assertLegalFeatureStatusTransition(feature.status, "pass", "evaluator");
    cursor = buildTransitionedRun(cursor, "final_verifying", "runtime", "quality gate authorized PASS", nowIso);
    cursor = buildTransitionedRun(cursor, "completed", "runtime", "feature verification completed", nowIso);

    feature.status = "pass";
    feature.verifiedBy = "evaluator";
    feature.verifiedAt = outcome.record.evaluatedAt;
    feature.evidencePath = cleanReportPath;
    feature.evaluationRecordPath = cleanRecordPath;
    feature.snapshotHash = outcome.record.snapshotHash;

    saveFeatureCatalog(repoRoot, catalog);
    saveRuntimeState(repoRoot, {
      ...state,
      updatedAt: nowIso,
      activeRun: null,
      completedRuns: [
        ...state.completedRuns,
        {
          runId: active.runId,
          featureId: active.featureId,
          outcome: "pass",
          iterations: active.iteration,
          finishedAt: nowIso
        }
      ]
    });
    return { outcome, featureStatus: "pass", finalPhase: "completed" };
  }

  assertLegalFeatureStatusTransition(feature.status, "failed", "evaluator");
  const exhausted = active.iteration >= active.retryBudgets.maxIterations;
  const targetPhase: "retrying" | "escalated" = exhausted ? "escalated" : "retrying";
  cursor = buildTransitionedRun(
    cursor,
    targetPhase,
    "runtime",
    exhausted ? "FAIL verdict exhausted retry budget; escalating" : "FAIL verdict; entering bounded retry",
    nowIso
  );

  feature.status = "failed";
  feature.evidencePath = cleanReportPath;
  feature.evaluationRecordPath = cleanRecordPath;

  saveFeatureCatalog(repoRoot, catalog);
  saveRuntimeState(repoRoot, { ...state, updatedAt: nowIso, activeRun: cursor });
  return { outcome, featureStatus: "failed", finalPhase: targetPhase };
}
