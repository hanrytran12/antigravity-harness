import type {
  FeatureCatalog,
  FeatureStatus,
  RuntimeState,
  StateVerificationIssue,
  StateVerificationResult
} from "../domain/types.js";
import { isHarnessError } from "../shared/errors.js";
import { resolveContainedEvaluationFile } from "../shared/path-guard.js";
import { inspectWorkspaceLock, type LockCheckOptions } from "../shared/workspace-lock.js";
import { evaluateQualityGate } from "./quality-gate.js";
import { loadFeatureCatalog, loadRuntimeState } from "./state-store.js";

export function verifyStateIntegrity(
  repoRoot: string,
  lockOptions: LockCheckOptions = {}
): StateVerificationResult {
  const issues: StateVerificationIssue[] = [];
  const counts: Record<FeatureStatus, number> = {
    pending: 0,
    "pending-review": 0,
    failed: 0,
    pass: 0
  };

  let catalog: FeatureCatalog | null = null;
  try {
    catalog = loadFeatureCatalog(repoRoot);
  } catch (err) {
    issues.push({ code: "ERR_SCHEMA_INVALID", message: err instanceof Error ? err.message : String(err) });
  }

  let runtime: RuntimeState | null = null;
  try {
    runtime = loadRuntimeState(repoRoot);
  } catch (err) {
    issues.push({ code: "ERR_SCHEMA_INVALID", message: err instanceof Error ? err.message : String(err) });
  }

  if (catalog) {
    verifyCatalogEntries(repoRoot, catalog, counts, issues);
  }
  if (catalog && runtime?.activeRun) {
    verifyActiveRunConsistency(catalog, runtime, issues);
  }

  const lock = inspectWorkspaceLock(repoRoot, lockOptions);
  if (lock.present && lock.stale) {
    issues.push({
      code: lock.corrupt ? "ERR_LOCK_CORRUPT" : "ERR_LOCK_HELD",
      message: `Stale workspace lock detected (${lock.reason ?? "unknown"}); run resume to recover`
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    activeFeatureId: runtime?.activeRun?.featureId ?? null,
    activePhase: runtime?.activeRun?.phase ?? "idle",
    featureCounts: counts
  };
}

function verifyCatalogEntries(
  repoRoot: string,
  catalog: FeatureCatalog,
  counts: Record<FeatureStatus, number>,
  issues: StateVerificationIssue[]
): void {
  for (const f of catalog.features) {
    counts[f.status] += 1;
    if (f.status !== "pass") {
      continue;
    }
    if (f.verifiedBy !== "evaluator") {
      issues.push({ code: "ERR_SELF_APPROVAL_FORBIDDEN", message: `Passed feature '${f.id}' missing verifiedBy='evaluator'` });
    }
    if (typeof f.evidencePath !== "string") {
      issues.push({ code: "ERR_PATH_CONTAINMENT", message: `Passed feature '${f.id}' missing evidencePath` });
    } else {
      try {
        resolveContainedEvaluationFile(repoRoot, f.evidencePath);
      } catch (err) {
        issues.push({
          code: isHarnessError(err) ? err.code : "ERR_QUALITY_GATE_FAILED",
          message: err instanceof Error ? err.message : String(err)
        });
      }
    }
    const requiresBoundRecord =
      f.evaluationRecordPath !== undefined ||
      (typeof f.lastRunId === "string" && f.lastRunId.length > 0) ||
      (typeof f.snapshotHash === "string" && f.snapshotHash.length > 0);
    if (requiresBoundRecord) {
      verifyBoundEvaluationRecord(repoRoot, f, issues);
    }
  }
  if (counts["pending-review"] > 1) {
    issues.push({
      code: "ERR_CONCURRENT_FEATURE",
      message: `Found ${counts["pending-review"]} features in 'pending-review'; max allowed is 1`
    });
  }
}

function verifyBoundEvaluationRecord(
  repoRoot: string,
  f: FeatureCatalog["features"][number],
  issues: StateVerificationIssue[]
): void {
  if (typeof f.evaluationRecordPath !== "string" || !f.evaluationRecordPath.trim()) {
    issues.push({
      code: "ERR_QUALITY_GATE_FAILED",
      message: `V2 passed feature '${f.id}' missing non-empty evaluationRecordPath`
    });
    return;
  }
  if (!f.lastRunId || !f.snapshotHash) {
    issues.push({
      code: "ERR_QUALITY_GATE_FAILED",
      message: `Passed feature '${f.id}' has evaluationRecordPath but lacks lastRunId or snapshotHash`
    });
    return;
  }
  try {
    const outcome = evaluateQualityGate(repoRoot, f.evaluationRecordPath, {
      featureId: f.id,
      runId: f.lastRunId,
      iteration: f.loopIterations,
      iterationId: `${f.id}-iter-${f.loopIterations}`,
      expectedSnapshotHash: f.snapshotHash,
      checkLiveSnapshot: false
    });
    if (!outcome.authorized || outcome.verdict !== "PASS") {
      issues.push({ code: "ERR_QUALITY_GATE_FAILED", message: `Passed feature '${f.id}' bound record did not authorize PASS` });
    }
    if (outcome.record.reportPath !== f.evidencePath) {
      issues.push({
        code: "ERR_QUALITY_GATE_FAILED",
        message: `Passed feature '${f.id}' evidencePath '${String(f.evidencePath)}' does not match bound record reportPath '${outcome.record.reportPath}'`
      });
    }
  } catch (err) {
    issues.push({
      code: isHarnessError(err) ? err.code : "ERR_QUALITY_GATE_FAILED",
      message: err instanceof Error ? err.message : String(err)
    });
  }
}

function verifyActiveRunConsistency(
  catalog: FeatureCatalog,
  runtime: RuntimeState,
  issues: StateVerificationIssue[]
): void {
  const active = runtime.activeRun;
  if (!active) {
    return;
  }
  const feat = catalog.features.find((f) => f.id === active.featureId);
  if (!feat) {
    issues.push({ code: "ERR_STATE_INCONSISTENT", message: `Active run references unknown feature '${active.featureId}'` });
    return;
  }
  if (feat.status === "pass" && active.phase !== "idle" && active.phase !== "completed") {
    issues.push({
      code: "ERR_STATE_INCONSISTENT",
      message: `Active run '${active.runId}' (phase '${active.phase}') references feature '${feat.id}' which is already 'pass'`
    });
    return;
  }
  if (
    (active.phase === "planning" ||
      active.phase === "implementing" ||
      active.phase === "self_verifying" ||
      active.phase === "checkpointed") &&
    feat.status === "pending-review"
  ) {
    issues.push({
      code: "ERR_STATE_INCONSISTENT",
      message: `Active run is in pre-review phase '${active.phase}' while feature '${feat.id}' is already 'pending-review'`
    });
  }
  if ((active.phase === "awaiting_review" || active.phase === "under_review") && feat.status !== "pending-review") {
    issues.push({
      code: "ERR_STATE_INCONSISTENT",
      message: `Active run is in '${active.phase}' but feature '${feat.id}' status is '${feat.status}'`
    });
  }
}
