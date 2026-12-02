import { buildCheckerInputPacket } from "../adapters/capability-detector.js";
import type { CheckerInvocationOutcome, PlatformAdapter } from "../adapters/platform-adapter.js";
import { HarnessError } from "../shared/errors.js";
import { withWorkspaceLock, type AcquireLockOptions } from "../shared/workspace-lock.js";
import { emitRunEvent } from "./event-logger.js";
import type { ApplyGateResult } from "./gate-applier.js";
import { RecoveryCoordinator } from "./recovery-coordinator.js";
import { findFeatureOrThrow, requireActiveRun } from "./run-helpers.js";
import { RuntimeController } from "./state-machine.js";
import { loadFeatureCatalog, loadRuntimeState } from "./state-store.js";

export interface ReviewCycleOptions {
  readonly timeoutMs?: number;
  readonly modifiedFiles?: readonly string[];
  readonly planPath?: string;
  readonly now?: () => number;
  readonly lockOptions?: AcquireLockOptions;
}

export interface ReviewCycleResult {
  readonly status: "passed" | "failed_retrying" | "escalated" | "fallback_required";
  readonly attempts: number;
  readonly lastInvocation: CheckerInvocationOutcome;
  readonly gateResult: ApplyGateResult | null;
}

export async function runBoundedReviewCycle(
  repoRoot: string,
  adapter: PlatformAdapter,
  options: ReviewCycleOptions = {}
): Promise<ReviewCycleResult> {
  const nowFn = options.now ?? Date.now;
  const controller = new RuntimeController(repoRoot, { now: nowFn, lockOptions: options.lockOptions });
  const recovery = new RecoveryCoordinator(repoRoot, { now: nowFn, lockOptions: options.lockOptions });

  let attempts = 0;
  // maxInfraRetries = retries after initial attempt => total bounded turns = maxInfraRetries + 1
  const initialRun = requireActiveRun(loadRuntimeState(repoRoot));
  if (
    initialRun.phase === "escalated" ||
    initialRun.retryBudgets.infraAttempts > initialRun.retryBudgets.maxInfraRetries
  ) {
    throw new HarnessError("ERR_RETRY_BUDGET_EXHAUSTED", "Cannot run review cycle; infrastructure retry budget exhausted");
  }
  const maxLoopTurns = Math.max(1, initialRun.retryBudgets.maxInfraRetries - initialRun.retryBudgets.infraAttempts + 1);

  for (let turn = 0; turn < maxLoopTurns; turn += 1) {
    const state = loadRuntimeState(repoRoot);
    const active = requireActiveRun(state);
    if (active.phase === "escalated") {
      throw new HarnessError("ERR_RETRY_BUDGET_EXHAUSTED", "Cannot run review cycle on escalated run");
    }
    if (active.phase !== "awaiting_review") {
      throw new HarnessError("ERR_ILLEGAL_TRANSITION", `Review cycle requires 'awaiting_review', got '${active.phase}'`);
    }
    const feature = findFeatureOrThrow(loadFeatureCatalog(repoRoot).features, active.featureId);
    const packet = buildCheckerInputPacket({
      run: active,
      feature,
      modifiedFiles: options.modifiedFiles,
      planPath: options.planPath
    });

    recovery.recordCheckpoint("pre_checker", `invoking checker attempt ${attempts + 1}`);
    attempts += 1;
    withWorkspaceLock(repoRoot, { ...options.lockOptions, now: nowFn }, () => {
      emitRunEvent(repoRoot, active, "evaluator", "checker_invoked", "ok", {
        timestamp: new Date(nowFn()).toISOString(), details: { attempt: attempts }
      });
    });
    const outcome = await adapter.invokeChecker(packet, { timeoutMs: options.timeoutMs });
    recovery.recordCheckpoint("post_checker", `checker status=${outcome.status}`);
    withWorkspaceLock(repoRoot, { ...options.lockOptions, now: nowFn }, () => {
      emitRunEvent(
        repoRoot,
        active,
        "evaluator",
        "checker_result",
        outcome.status === "completed" ? "ok" : outcome.status === "fallback_required" ? "fallback" : "fail",
        {
          timestamp: new Date(nowFn()).toISOString(),
          durationMs: outcome.durationMs,
          evidenceRef: outcome.reportPath ?? undefined,
          errorCode: outcome.errorCode ?? undefined,
          details: { status: outcome.status, attempt: attempts, invocationId: outcome.invocationId }
        }
      );
    });

    if (outcome.status === "fallback_required") {
      return { status: "fallback_required", attempts, lastInvocation: outcome, gateResult: null };
    }
    if (outcome.status === "completed" && outcome.recordPath) {
      const gateResult = controller.applyQualityGate(outcome.recordPath);
      const status =
        gateResult.finalPhase === "completed"
          ? "passed"
          : gateResult.finalPhase === "escalated"
            ? "escalated"
            : "failed_retrying";
      return { status, attempts, lastInvocation: outcome, gateResult };
    }

    const kind =
      outcome.status === "timeout"
        ? "timeout"
        : outcome.status === "missing_output"
          ? "missing_output"
          : "invocation_failed";
    const infraRes = recovery.recordInfraFailure(kind, outcome.errorMessage ?? `checker ${outcome.status}`);
    if (infraRes.escalated) {
      return { status: "escalated", attempts, lastInvocation: outcome, gateResult: null };
    }
  }

  throw new HarnessError("ERR_RETRY_BUDGET_EXHAUSTED", "Bounded review cycle exhausted infrastructure retries");
}
