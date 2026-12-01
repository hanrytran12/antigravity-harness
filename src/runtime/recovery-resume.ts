import * as fs from "node:fs";
import * as path from "node:path";
import type { ActiveRunState, RuntimeState } from "../domain/types.js";
import { HarnessError, isHarnessError, type HarnessErrorCode } from "../shared/errors.js";
import { assertSafeRelativePath, resolveEvaluationRoot } from "../shared/path-guard.js";
import { applyQualityGateVerdict, buildVerdictKey, type ApplyGateResult } from "./gate-applier.js";
import { makeRecoveryCheckpoint, reconcileTornFail, reconcileTornPass, reconcileTornSubmit } from "./recovery-reconciler.js";
import { buildTransitionedRun } from "./run-helpers.js";
import { loadFeatureCatalog, loadRuntimeState, saveRuntimeState } from "./state-store.js";

const SAFE_FEATURE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export type RecoveryAction =
  | "idle" | "continue_phase" | "complete_submission" | "invoke_checker"
  | "applied_pending_verdict" | "start_next_iteration" | "artifact_invalid"
  | "await_human_escalation" | "noop";

export interface RecoveryReport {
  readonly action: RecoveryAction;
  readonly recoveredStaleLock: boolean;
  readonly duplicateVerdictPrevented: boolean;
  readonly activeRun: ActiveRunState | null;
  readonly expectedRecordPath: string | null;
  readonly appliedGate: ApplyGateResult | null;
  readonly errorCode: HarnessErrorCode | null;
  readonly errorMessage: string | null;
}

interface RecoveryCtx {
  readonly repoRoot: string;
  readonly state: RuntimeState;
  readonly active: ActiveRunState;
  readonly nowIso: string;
  readonly recoveredStaleLock: boolean;
}

export function recoverRunTransaction(
  repoRoot: string,
  state: RuntimeState,
  nowIso: string,
  recoveredStaleLock: boolean
): RecoveryReport {
  const active = state.activeRun;
  if (!active) {
    return makeReport("idle", recoveredStaleLock);
  }
  if (active.phase === "escalated") {
    const safePath = SAFE_FEATURE_ID_RE.test(active.featureId)
      ? `evaluations/evaluation-record-${active.featureId}-iter-${active.iteration}.json`
      : null;
    return makeReport("await_human_escalation", recoveredStaleLock, {
      activeRun: active,
      expectedRecordPath: safePath,
      errorCode: "ERR_RETRY_BUDGET_EXHAUSTED",
      errorMessage: active.escalationReason ?? "Run is escalated to human"
    });
  }

  const ctx: RecoveryCtx = { repoRoot, state, active, nowIso, recoveredStaleLock };
  let expectedRecordPath: string;
  try {
    resolveEvaluationRoot(repoRoot);
    if (!SAFE_FEATURE_ID_RE.test(active.featureId)) {
      throw new HarnessError("ERR_PATH_CONTAINMENT", `Unsafe featureId '${active.featureId}' in active run`);
    }
    expectedRecordPath = assertSafeRelativePath(
      `evaluations/evaluation-record-${active.featureId}-iter-${active.iteration}.json`,
      "evaluations"
    );
  } catch (err) {
    return failRecovering(ctx, null, err);
  }

  const feature = loadFeatureCatalog(repoRoot).features.find((f) => f.id === active.featureId);
  if (!feature) {
    return failRecovering(ctx, expectedRecordPath, new HarnessError("ERR_STATE_INCONSISTENT", `Active run feature '${active.featureId}' missing from feature_list.json`));
  }

  if (feature.status === "pass") {
    try {
      const res = reconcileTornPass(repoRoot, state, active, feature, expectedRecordPath, nowIso);
      return makeReport("applied_pending_verdict", recoveredStaleLock, {
        duplicateVerdictPrevented: res.duplicateVerdictPrevented, expectedRecordPath, appliedGate: res.appliedGate
      });
    } catch (err) {
      return failRecovering(ctx, expectedRecordPath, err);
    }
  }

  if (active.phase === "retrying") {
    const key = buildVerdictKey(active.runId, active.iterationId, expectedRecordPath);
    return makeReport("start_next_iteration", recoveredStaleLock, {
      duplicateVerdictPrevented: (active.appliedVerdictKeys ?? []).includes(key), activeRun: active, expectedRecordPath
    });
  }

  if (active.phase === "self_verifying" || active.phase === "checkpointed") {
    if (feature.status === "pending-review" && feature.lastRunId === active.runId) {
      const reconciled = reconcileTornSubmit(repoRoot, state, active, feature, nowIso);
      return makeReport("invoke_checker", recoveredStaleLock, { activeRun: reconciled, expectedRecordPath });
    }
    return makeReport(active.phase === "checkpointed" ? "complete_submission" : "continue_phase", recoveredStaleLock, {
      activeRun: active, expectedRecordPath
    });
  }

  if (active.phase === "recovering") {
    if (feature.status === "failed" && feature.evaluationRecordPath === expectedRecordPath) {
      return tryReconcileTornFail(ctx, expectedRecordPath);
    }
    return makeReport("artifact_invalid", recoveredStaleLock, {
      activeRun: active,
      expectedRecordPath,
      errorCode: (active.lastErrorCode as HarnessErrorCode | null) ?? "ERR_STATE_INCONSISTENT",
      errorMessage: active.lastErrorMessage ?? "Run is in recovering state due to unresolved error"
    });
  }

  if (active.phase === "awaiting_review" || active.phase === "under_review") {
    const key = buildVerdictKey(active.runId, active.iterationId, expectedRecordPath);
    if ((active.appliedVerdictKeys ?? []).includes(key)) {
      return makeReport("noop", recoveredStaleLock, { duplicateVerdictPrevented: true, activeRun: active, expectedRecordPath });
    }
    if (feature.status === "failed" && feature.evaluationRecordPath === expectedRecordPath) {
      return tryReconcileTornFail(ctx, expectedRecordPath);
    }
    if (!entryExists(path.join(repoRoot, expectedRecordPath))) {
      return makeReport("invoke_checker", recoveredStaleLock, { activeRun: active, expectedRecordPath });
    }
    try {
      const appliedGate = applyQualityGateVerdict(repoRoot, expectedRecordPath, nowIso);
      return makeReport("applied_pending_verdict", recoveredStaleLock, {
        activeRun: loadRuntimeState(repoRoot).activeRun, expectedRecordPath, appliedGate
      });
    } catch (err) {
      return failRecovering(ctx, expectedRecordPath, err);
    }
  }

  return makeReport("continue_phase", recoveredStaleLock, { activeRun: active, expectedRecordPath });
}

function tryReconcileTornFail(ctx: RecoveryCtx, expectedRecordPath: string): RecoveryReport {
  try {
    const res = reconcileTornFail(ctx.repoRoot, ctx.state, ctx.active, expectedRecordPath, ctx.nowIso);
    return makeReport("applied_pending_verdict", ctx.recoveredStaleLock, {
      activeRun: res.updatedRun, expectedRecordPath, appliedGate: res.appliedGate
    });
  } catch (err) {
    return failRecovering(ctx, expectedRecordPath, err);
  }
}

function failRecovering(ctx: RecoveryCtx, expectedRecordPath: string | null, err: unknown): RecoveryReport {
  const code: HarnessErrorCode = isHarnessError(err) ? err.code : "ERR_QUALITY_GATE_FAILED";
  const msg = err instanceof Error ? err.message : String(err);
  if (ctx.active.phase === "recovering" && ctx.active.lastErrorCode === code && ctx.active.lastErrorMessage === msg) {
    return makeReport("artifact_invalid", ctx.recoveredStaleLock, { activeRun: ctx.active, expectedRecordPath, errorCode: code, errorMessage: msg });
  }
  const moved = ctx.active.phase === "recovering" ? ctx.active : buildTransitionedRun(ctx.active, "recovering", "runtime", `recovery failed: ${msg}`, ctx.nowIso);
  const chk = makeRecoveryCheckpoint(moved, ctx.nowIso, `artifact/state invalid (${code})`);
  const updated: ActiveRunState = {
    ...moved, updatedAt: ctx.nowIso, checkpoints: [...(ctx.active.checkpoints ?? []), chk], lastErrorCode: code, lastErrorMessage: msg
  };
  saveRuntimeState(ctx.repoRoot, { ...ctx.state, updatedAt: ctx.nowIso, activeRun: updated });
  return makeReport("artifact_invalid", ctx.recoveredStaleLock, { activeRun: updated, expectedRecordPath, errorCode: code, errorMessage: msg });
}

function entryExists(target: string): boolean {
  try {
    fs.lstatSync(target);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw err;
  }
}

function makeReport(
  action: RecoveryAction,
  recoveredStaleLock: boolean,
  fields: Partial<Omit<RecoveryReport, "action" | "recoveredStaleLock">> = {}
): RecoveryReport {
  return {
    action,
    recoveredStaleLock,
    duplicateVerdictPrevented: fields.duplicateVerdictPrevented ?? false,
    activeRun: fields.activeRun ?? null,
    expectedRecordPath: fields.expectedRecordPath ?? null,
    appliedGate: fields.appliedGate ?? null,
    errorCode: fields.errorCode ?? null,
    errorMessage: fields.errorMessage ?? null
  };
}
