import type { ActiveRunState, CheckpointRecord, FeatureRecord, RuntimeState } from "../domain/types.js";
import { generateId } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath } from "../shared/path-guard.js";
import { buildVerdictKey, type ApplyGateResult } from "./gate-applier.js";
import { evaluateQualityGate } from "./quality-gate.js";
import { buildSubmittedRun, buildTransitionedRun } from "./run-helpers.js";
import { saveRuntimeState } from "./state-store.js";

export function makeRecoveryCheckpoint(active: ActiveRunState, nowIso: string, note: string): CheckpointRecord {
  return {
    checkpointId: generateId("chk"),
    stage: "recovery",
    phase: active.phase,
    iteration: active.iteration,
    snapshotHash: active.snapshotHash,
    timestamp: nowIso,
    note
  };
}

export function reconcileTornSubmit(
  repoRoot: string,
  state: RuntimeState,
  active: ActiveRunState,
  feature: FeatureRecord,
  nowIso: string
): ActiveRunState {
  const submitted = buildSubmittedRun(active, nowIso, feature.snapshotHash ?? active.snapshotHash);
  const recoveryChk = makeRecoveryCheckpoint(submitted, nowIso, "reconciled torn submit transaction");
  const updated: ActiveRunState = {
    ...submitted,
    checkpoints: [...(submitted.checkpoints ?? []), recoveryChk]
  };
  saveRuntimeState(repoRoot, { ...state, updatedAt: nowIso, activeRun: updated });
  return updated;
}

export function reconcileTornPass(
  repoRoot: string,
  state: RuntimeState,
  active: ActiveRunState,
  feature: FeatureRecord,
  expectedRecordPath: string,
  nowIso: string
): { readonly appliedGate: ApplyGateResult; readonly duplicateVerdictPrevented: boolean } {
  if (feature.verifiedBy !== "evaluator") {
    throw new HarnessError("ERR_SELF_APPROVAL_FORBIDDEN", `Torn pass feature '${feature.id}' missing verifiedBy='evaluator'`);
  }
  if (feature.lastRunId !== active.runId) {
    throw new HarnessError("ERR_STATE_INCONSISTENT", `Torn pass feature '${feature.id}' lastRunId mismatch`);
  }
  if (feature.evaluationRecordPath !== expectedRecordPath) {
    throw new HarnessError(
      "ERR_STATE_INCONSISTENT",
      `Torn pass feature '${feature.id}' evaluationRecordPath '${String(feature.evaluationRecordPath)}' does not match '${expectedRecordPath}'`
    );
  }
  const boundHash = active.snapshotHash ?? feature.snapshotHash ?? "";
  const outcome = evaluateQualityGate(repoRoot, expectedRecordPath, {
    featureId: active.featureId,
    runId: active.runId,
    iteration: active.iteration,
    iterationId: active.iterationId,
    expectedSnapshotHash: boundHash,
    checkLiveSnapshot: false
  });
  if (!outcome.authorized || outcome.verdict !== "PASS") {
    throw new HarnessError("ERR_QUALITY_GATE_FAILED", "Torn pass evaluation record did not authorize PASS");
  }
  const cleanReportPath = assertSafeRelativePath(outcome.record.reportPath, "evaluations");
  if (feature.evidencePath !== cleanReportPath) {
    throw new HarnessError("ERR_STATE_INCONSISTENT", `Torn pass evidencePath mismatch for '${feature.id}'`);
  }
  const verdictKey = buildVerdictKey(active.runId, active.iterationId, expectedRecordPath);
  const alreadyRecorded = state.completedRuns.some((c) => c.runId === active.runId);
  const postGateCheckpoint: CheckpointRecord = {
    checkpointId: generateId("chk"),
    stage: "post_gate",
    phase: "completed",
    iteration: active.iteration,
    snapshotHash: outcome.record.snapshotHash,
    timestamp: nowIso,
    note: "reconciled torn PASS transaction"
  };
  const completedRuns = alreadyRecorded
    ? state.completedRuns
    : [
        ...state.completedRuns,
        {
          runId: active.runId,
          featureId: active.featureId,
          outcome: "pass" as const,
          iterations: active.iteration,
          finishedAt: nowIso,
          verdictKey,
          postGateCheckpoint
        }
      ];
  saveRuntimeState(repoRoot, { ...state, updatedAt: nowIso, activeRun: null, completedRuns });
  return {
    appliedGate: { outcome, featureStatus: "pass", finalPhase: "completed", verdictKey },
    duplicateVerdictPrevented: alreadyRecorded
  };
}

export function reconcileTornFail(
  repoRoot: string,
  state: RuntimeState,
  active: ActiveRunState,
  expectedRecordPath: string,
  nowIso: string
): { readonly appliedGate: ApplyGateResult; readonly updatedRun: ActiveRunState } {
  const outcome = evaluateQualityGate(repoRoot, expectedRecordPath, {
    featureId: active.featureId,
    runId: active.runId,
    iteration: active.iteration,
    iterationId: active.iterationId,
    expectedSnapshotHash: active.snapshotHash ?? "",
    checkLiveSnapshot: false
  });
  if (outcome.authorized || outcome.verdict !== "FAIL") {
    throw new HarnessError("ERR_STATE_INCONSISTENT", "Torn fail feature does not match a FAIL evaluation record");
  }
  const verdictKey = buildVerdictKey(active.runId, active.iterationId, expectedRecordPath);
  const exhausted = active.iteration >= active.retryBudgets.maxIterations;
  const targetPhase: "retrying" | "escalated" = exhausted ? "escalated" : "retrying";
  const reason = exhausted ? "Reconciled torn FAIL (maxIterations exhausted)" : "Reconciled torn FAIL; entering bounded retry";

  let cursor = active;
  if (cursor.phase === "awaiting_review") {
    cursor = buildTransitionedRun(cursor, "under_review", "evaluator", "reconciling torn FAIL review", nowIso);
  }
  if (cursor.phase === "under_review" || cursor.phase === "recovering") {
    cursor = buildTransitionedRun(cursor, "quality_gate", "runtime", "reconciling torn FAIL gate", nowIso);
  }
  cursor = buildTransitionedRun(cursor, targetPhase, "runtime", reason, nowIso);

  const postGateChk: CheckpointRecord = {
    checkpointId: generateId("chk"),
    stage: "post_gate",
    phase: targetPhase,
    iteration: active.iteration,
    snapshotHash: active.snapshotHash,
    timestamp: nowIso,
    note: reason
  };
  const recoveryChk = makeRecoveryCheckpoint(cursor, nowIso, "reconciled torn FAIL transaction");
  const prevKeys = active.appliedVerdictKeys ?? [];
  const nextKeys = prevKeys.includes(verdictKey) ? prevKeys : [...prevKeys, verdictKey];
  const updatedRun: ActiveRunState = {
    ...cursor,
    checkpoints: [...(active.checkpoints ?? []), postGateChk, recoveryChk],
    appliedVerdictKeys: nextKeys,
    escalationReason: exhausted ? reason : active.escalationReason ?? null,
    retryHistory: [
      ...(active.retryHistory ?? []),
      {
        timestamp: nowIso,
        category: "implementation",
        kind: "evaluator_fail",
        attempt: active.iteration,
        maxAttempts: active.retryBudgets.maxIterations,
        iteration: active.iteration,
        reason: outcome.reasons.join("; ") || "Evaluator FAIL"
      }
    ],
    lastErrorCode: null,
    lastErrorMessage: null
  };
  saveRuntimeState(repoRoot, { ...state, updatedAt: nowIso, activeRun: updatedRun });
  return {
    appliedGate: { outcome, featureStatus: "failed", finalPhase: targetPhase, verdictKey },
    updatedRun
  };
}
