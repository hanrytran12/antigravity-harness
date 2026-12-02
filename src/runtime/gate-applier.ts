import {
  assertLegalFeatureStatusTransition,
  assertLegalPhaseTransition
} from "../domain/transitions.js";
import type { ActiveRunState, CheckpointRecord, FeatureCatalog, RuntimeState } from "../domain/types.js";
import { generateId } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath } from "../shared/path-guard.js";
import { emitRunEvent, ensureEventLogWritable } from "./event-logger.js";
import { evaluateQualityGate, type QualityGateOutcome } from "./quality-gate.js";
import { buildTransitionedRun, findFeatureOrThrow, requireActiveRun } from "./run-helpers.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog, saveRuntimeState } from "./state-store.js";

export interface ApplyGateResult {
  readonly outcome: QualityGateOutcome;
  readonly featureStatus: "pass" | "failed";
  readonly finalPhase: "completed" | "retrying" | "escalated";
  readonly verdictKey: string;
}

export function buildVerdictKey(runId: string, iterationId: string, recordPath: string): string {
  return `${runId}:${iterationId}:${recordPath}`;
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

  const cleanRecordPath = assertSafeRelativePath(recordRelativePath, "evaluations");
  const verdictKey = buildVerdictKey(active.runId, active.iterationId, cleanRecordPath);
  if ((active.appliedVerdictKeys ?? []).includes(verdictKey)) {
    throw new HarnessError("ERR_STATE_INCONSISTENT", `Duplicate evaluation verdict rejected: ${verdictKey}`, {
      verdictKey
    });
  }

  let cursor = active;
  if (cursor.phase === "awaiting_review") {
    assertLegalPhaseTransition(cursor.phase, "under_review", "evaluator");
    cursor = buildTransitionedRun(cursor, "under_review", "evaluator", "evaluator started review", nowIso);
  }
  assertLegalPhaseTransition(cursor.phase, "quality_gate", "evaluator");
  cursor = buildTransitionedRun(cursor, "quality_gate", "evaluator", "evaluating report against quality gate", nowIso);

  const outcome = evaluateQualityGate(repoRoot, cleanRecordPath, {
    featureId: active.featureId,
    runId: active.runId,
    iteration: active.iteration,
    iterationId: active.iterationId,
    expectedSnapshotHash: active.snapshotHash,
    checkLiveSnapshot: options.checkLiveSnapshot
  });
  const cleanReportPath = assertSafeRelativePath(outcome.record.reportPath, "evaluations");
  ensureEventLogWritable(repoRoot, active.runId);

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

    const postGateCheckpoint: CheckpointRecord = {
      checkpointId: generateId("chk"),
      stage: "post_gate",
      phase: "completed",
      iteration: active.iteration,
      snapshotHash: outcome.record.snapshotHash,
      timestamp: nowIso,
      note: "quality gate authorized PASS"
    };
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
          finishedAt: nowIso,
          verdictKey,
          postGateCheckpoint
        }
      ]
    });
    for (const cmd of outcome.record.commands) {
      emitRunEvent(repoRoot, cursor, "evaluator", "command_executed", cmd.status === "PASS" ? "ok" : "fail", {
        timestamp: nowIso, command: cmd.command, exitCode: cmd.exitCode, evidenceRef: cleanReportPath
      });
    }
    emitRunEvent(repoRoot, cursor, "evaluator", "quality_gate_verdict", "ok", {
      timestamp: nowIso, evidenceRef: cleanReportPath, details: { verdict: "PASS", recordPath: cleanRecordPath, verdictKey }
    });
    emitRunEvent(repoRoot, cursor, "runtime", "run_completed", "ok", { timestamp: nowIso, evidenceRef: cleanReportPath });
    return { outcome, featureStatus: "pass", finalPhase: "completed", verdictKey };
  }

  assertLegalFeatureStatusTransition(feature.status, "failed", "evaluator");
  const exhausted = active.iteration >= active.retryBudgets.maxIterations;
  const targetPhase: "retrying" | "escalated" = exhausted ? "escalated" : "retrying";
  const reason = exhausted ? "FAIL verdict exhausted maxIterations budget; escalating" : "FAIL verdict; entering bounded retry";
  cursor = buildTransitionedRun(cursor, targetPhase, "runtime", reason, nowIso);

  const checkpoint: CheckpointRecord = {
    checkpointId: generateId("chk"),
    stage: "post_gate",
    phase: targetPhase,
    iteration: active.iteration,
    snapshotHash: active.snapshotHash,
    timestamp: nowIso,
    note: reason
  };
  const updatedRun: ActiveRunState = {
    ...cursor,
    checkpoints: [...(active.checkpoints ?? []), checkpoint],
    appliedVerdictKeys: [...(active.appliedVerdictKeys ?? []), verdictKey],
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
    ]
  };

  feature.status = "failed";
  feature.evidencePath = cleanReportPath;
  feature.evaluationRecordPath = cleanRecordPath;

  saveFeatureCatalog(repoRoot, catalog);
  saveRuntimeState(repoRoot, { ...state, updatedAt: nowIso, activeRun: updatedRun });
  for (const cmd of outcome.record.commands) {
    emitRunEvent(repoRoot, updatedRun, "evaluator", "command_executed", cmd.status === "PASS" ? "ok" : "fail", {
      timestamp: nowIso, command: cmd.command, exitCode: cmd.exitCode, evidenceRef: cleanReportPath
    });
  }
  emitRunEvent(repoRoot, updatedRun, "evaluator", "quality_gate_verdict", "fail", {
    timestamp: nowIso, evidenceRef: cleanReportPath, details: { verdict: "FAIL", reasons: outcome.reasons, recordPath: cleanRecordPath }
  });
  if (exhausted) {
    emitRunEvent(repoRoot, updatedRun, "runtime", "escalation", "escalated", {
      timestamp: nowIso, errorCode: "ERR_RETRY_BUDGET_EXHAUSTED", details: { reason }
    });
  }
  return { outcome, featureStatus: "failed", finalPhase: targetPhase, verdictKey };
}
