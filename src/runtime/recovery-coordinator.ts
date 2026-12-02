import type {
  ActiveRunState,
  CheckpointRecord,
  CheckpointStage,
  ExecutionPhase,
  RetryAttemptRecord
} from "../domain/types.js";
import { generateId } from "../shared/atomic-fs.js";
import { HarnessError, type HarnessErrorCode } from "../shared/errors.js";
import { withWorkspaceLock, type AcquireLockOptions } from "../shared/workspace-lock.js";
import { emitRunEvent, ensureEventLogWritable } from "./event-logger.js";
import { recoverRunTransaction, type RecoveryAction, type RecoveryReport } from "./recovery-resume.js";
import { buildTransitionedRun, requireActiveRun } from "./run-helpers.js";
import { loadRuntimeState, saveRuntimeState } from "./state-store.js";

export { type RecoveryAction, type RecoveryReport };

export class RecoveryCoordinator {
  private readonly repoRoot: string;
  private readonly now: () => number;
  private readonly lockOptions: AcquireLockOptions;

  public constructor(
    repoRoot: string,
    options: { readonly now?: () => number; readonly lockOptions?: AcquireLockOptions } = {}
  ) {
    this.repoRoot = repoRoot;
    this.now = options.now ?? Date.now;
    this.lockOptions = options.lockOptions ?? {};
  }

  public recordCheckpoint(stage: CheckpointStage, note: string): CheckpointRecord {
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, () => {
      const state = loadRuntimeState(this.repoRoot);
      const active = requireActiveRun(state);
      const nowIso = new Date(this.now()).toISOString();
      const checkpoint: CheckpointRecord = {
        checkpointId: generateId("chk"),
        stage,
        phase: active.phase,
        iteration: active.iteration,
        snapshotHash: active.snapshotHash,
        timestamp: nowIso,
        note
      };
      const updated: ActiveRunState = {
        ...active,
        updatedAt: nowIso,
        checkpoints: [...(active.checkpoints ?? []), checkpoint]
      };
      ensureEventLogWritable(this.repoRoot, updated.runId);
      saveRuntimeState(this.repoRoot, { ...state, updatedAt: nowIso, activeRun: updated });
      return checkpoint;
    });
  }

  public recordSelfVerifyFailure(reason: string): {
    readonly escalated: boolean;
    readonly activeRun: ActiveRunState;
  } {
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, () => {
      const state = loadRuntimeState(this.repoRoot);
      const active = requireActiveRun(state);
      if (active.phase === "escalated") {
        throw new HarnessError("ERR_RETRY_BUDGET_EXHAUSTED", "Run is escalated; human intervention required");
      }
      if (active.phase !== "self_verifying") {
        throw new HarnessError("ERR_ILLEGAL_TRANSITION", `recordSelfVerifyFailure requires 'self_verifying', got '${active.phase}'`);
      }
      const nextAttempts = active.retryBudgets.selfVerifyAttempts + 1;
      const exhausted = nextAttempts >= active.retryBudgets.maxSelfVerifyRetries;
      const nowIso = new Date(this.now()).toISOString();
      const targetPhase: ExecutionPhase = exhausted ? "escalated" : "implementing";
      const entry: RetryAttemptRecord = {
        timestamp: nowIso,
        category: "implementation",
        kind: "self_verify_failed",
        attempt: nextAttempts,
        maxAttempts: active.retryBudgets.maxSelfVerifyRetries,
        iteration: active.iteration,
        reason
      };
      const moved = buildTransitionedRun(
        active,
        targetPhase,
        "runtime",
        exhausted
          ? `self-verify retry budget exhausted (${nextAttempts}/${active.retryBudgets.maxSelfVerifyRetries}): ${reason}`
          : `self-verify failed (${nextAttempts}/${active.retryBudgets.maxSelfVerifyRetries}): ${reason}`,
        nowIso
      );
      const updated: ActiveRunState = {
        ...moved,
        retryBudgets: { ...active.retryBudgets, selfVerifyAttempts: nextAttempts },
        retryHistory: [...(active.retryHistory ?? []), entry],
        escalationReason: exhausted ? `Self-verification retry budget exhausted: ${reason}` : active.escalationReason ?? null,
        lastErrorCode: exhausted ? "ERR_RETRY_BUDGET_EXHAUSTED" : "ERR_QUALITY_GATE_FAILED",
        lastErrorMessage: reason
      };
      ensureEventLogWritable(this.repoRoot, updated.runId);
      saveRuntimeState(this.repoRoot, { ...state, updatedAt: nowIso, activeRun: updated });
      emitRunEvent(this.repoRoot, updated, "runtime", exhausted ? "escalation" : "retry_recorded", exhausted ? "escalated" : "retry", {
        timestamp: nowIso, errorCode: updated.lastErrorCode ?? undefined, details: { category: "implementation", attempt: nextAttempts, reason }
      });
      return { escalated: exhausted, activeRun: updated };
    });
  }

  public recordInfraFailure(
    kind: "timeout" | "invocation_failed" | "missing_output",
    reason: string
  ): { readonly escalated: boolean; readonly activeRun: ActiveRunState } {
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, () => {
      const state = loadRuntimeState(this.repoRoot);
      const active = requireActiveRun(state);
      if (active.phase === "escalated") {
        throw new HarnessError("ERR_RETRY_BUDGET_EXHAUSTED", "Run is escalated; automatic infrastructure retries blocked");
      }
      if (active.phase !== "awaiting_review" && active.phase !== "under_review" && active.phase !== "recovering") {
        throw new HarnessError(
          "ERR_ILLEGAL_TRANSITION",
          `recordInfraFailure requires review/recovering phase, got '${active.phase}'`
        );
      }
      const nextAttempts = active.retryBudgets.infraAttempts + 1;
      const exhausted = nextAttempts > active.retryBudgets.maxInfraRetries;
      const nowIso = new Date(this.now()).toISOString();
      const entry: RetryAttemptRecord = {
        timestamp: nowIso,
        category: "infrastructure",
        kind,
        attempt: nextAttempts,
        maxAttempts: active.retryBudgets.maxInfraRetries,
        iteration: active.iteration,
        reason
      };
      let moved = active;
      if (exhausted) {
        moved = buildTransitionedRun(active, "escalated", "runtime", `infra budget exhausted (${kind}): ${reason}`, nowIso);
      } else {
        if (moved.phase !== "recovering") {
          moved = buildTransitionedRun(moved, "recovering", "runtime", `infra failure (${kind}): ${reason}`, nowIso);
        }
        moved = buildTransitionedRun(
          moved,
          "awaiting_review",
          "runtime",
          `recovered for retry (${nextAttempts}/${active.retryBudgets.maxInfraRetries})`,
          nowIso
        );
      }
      const errorCode: HarnessErrorCode = exhausted
        ? "ERR_RETRY_BUDGET_EXHAUSTED"
        : kind === "timeout"
          ? "ERR_TIMEOUT"
          : "ERR_ADAPTER_UNAVAILABLE";
      const updated: ActiveRunState = {
        ...moved,
        retryBudgets: { ...active.retryBudgets, infraAttempts: nextAttempts },
        retryHistory: [...(active.retryHistory ?? []), entry],
        escalationReason: exhausted ? `Infrastructure retry budget exhausted (${kind}): ${reason}` : active.escalationReason ?? null,
        lastErrorCode: errorCode,
        lastErrorMessage: reason
      };
      ensureEventLogWritable(this.repoRoot, updated.runId);
      saveRuntimeState(this.repoRoot, { ...state, updatedAt: nowIso, activeRun: updated });
      emitRunEvent(this.repoRoot, updated, "runtime", exhausted ? "escalation" : "retry_recorded", exhausted ? "escalated" : "retry", {
        timestamp: nowIso, errorCode, details: { category: "infrastructure", kind, attempt: nextAttempts, reason }
      });
      return { escalated: exhausted, activeRun: updated };
    });
  }

  public recoverAndResume(): RecoveryReport {
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, (_lock, recoveredStaleLock) => {
      const state = loadRuntimeState(this.repoRoot);
      const nowIso = new Date(this.now()).toISOString();
      const report = recoverRunTransaction(this.repoRoot, state, nowIso, recoveredStaleLock);
      const refRun = report.activeRun ?? state.activeRun;
      if (refRun) {
        const completedPass = report.action === "applied_pending_verdict" && report.appliedGate?.featureStatus === "pass";
        const eventRun = completedPass ? { ...refRun, phase: "completed" as const } : refRun;
        emitRunEvent(this.repoRoot, eventRun, "runtime", "recovery_action", report.errorCode ? "fail" : "ok", {
          timestamp: nowIso, errorCode: report.errorCode ?? undefined, details: { action: report.action, recoveredStaleLock }
        });
        if (completedPass) {
          emitRunEvent(this.repoRoot, eventRun, "runtime", "run_completed", "ok", {
            timestamp: nowIso, evidenceRef: report.appliedGate?.outcome.record.reportPath
          });
        }
      }
      return report;
    });
  }
}
