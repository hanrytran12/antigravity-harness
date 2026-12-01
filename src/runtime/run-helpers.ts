import type {
  ActiveRunState,
  ActorRole,
  ExecutionPhase,
  FeatureRecord,
  RuntimeState
} from "../domain/types.js";
import { generateId } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";

export function findFeatureOrThrow(features: FeatureRecord[], id: string): FeatureRecord {
  const found = features.find((f) => f.id === id);
  if (!found) {
    throw new HarnessError("ERR_FEATURE_NOT_FOUND", `Feature '${id}' not found in feature_list.json`, {
      featureId: id
    });
  }
  return found;
}

export function assertDependenciesSatisfied(feature: FeatureRecord, all: FeatureRecord[]): void {
  const deps = feature.dependencies ?? [];
  const unresolved = deps.filter((depId) => all.find((f) => f.id === depId)?.status !== "pass");
  if (unresolved.length > 0) {
    throw new HarnessError(
      "ERR_DEPENDENCY_UNRESOLVED",
      `Feature '${feature.id}' has unresolved dependencies: ${unresolved.join(", ")}`,
      { featureId: feature.id, unresolved }
    );
  }
}

export function assertNoConcurrentRun(
  state: RuntimeState,
  features: FeatureRecord[],
  targetFeatureId: string
): void {
  if (state.activeRun && state.activeRun.phase !== "idle" && state.activeRun.phase !== "completed") {
    throw new HarnessError(
      "ERR_CONCURRENT_FEATURE",
      `Cannot start '${targetFeatureId}' while '${state.activeRun.featureId}' is active (phase: ${state.activeRun.phase})`,
      { activeFeatureId: state.activeRun.featureId, activePhase: state.activeRun.phase }
    );
  }
  const otherInReview = features.find(
    (f) => f.status === "pending-review" && f.id !== targetFeatureId
  );
  if (otherInReview) {
    throw new HarnessError(
      "ERR_CONCURRENT_FEATURE",
      `Cannot start '${targetFeatureId}' while '${otherInReview.id}' is pending-review`,
      { otherFeatureId: otherInReview.id }
    );
  }
}

export function requireActiveRun(state: RuntimeState): ActiveRunState {
  if (!state.activeRun) {
    throw new HarnessError("ERR_NO_ACTIVE_RUN", "No active feature run in .harness/runtime-state.json");
  }
  return state.activeRun;
}

export function createInitialRun(
  feature: FeatureRecord,
  nowIso: string,
  maxIterations: number
): ActiveRunState {
  const iteration = (Number.isInteger(feature.loopIterations) ? feature.loopIterations : 0) + 1;
  return {
    runId: generateId("run"),
    featureId: feature.id,
    iteration,
    iterationId: `${feature.id}-iter-${iteration}`,
    ownerRole: "maker",
    phase: "planning",
    startedAt: nowIso,
    updatedAt: nowIso,
    snapshotHash: null,
    retryBudgets: {
      maxIterations,
      maxSelfVerifyRetries: 3,
      maxInfraRetries: 2,
      selfVerifyAttempts: 0,
      infraAttempts: 0
    },
    history: [
      { timestamp: nowIso, from: "idle", to: "bootstrap", actor: "runtime", reason: "start feature", iteration },
      { timestamp: nowIso, from: "bootstrap", to: "planning", actor: "runtime", reason: "bootstrap ready", iteration }
    ],
    lastErrorCode: null,
    lastErrorMessage: null
  };
}

export function deriveOwnerRole(phase: ExecutionPhase, current: ActorRole): ActorRole {
  if (phase === "awaiting_review" || phase === "under_review" || phase === "quality_gate") {
    return "evaluator";
  }
  if (phase === "escalated") {
    return "human";
  }
  if (phase === "planning" || phase === "implementing" || phase === "self_verifying" || phase === "retrying") {
    return "maker";
  }
  return current;
}

export function buildSubmittedRun(
  active: ActiveRunState,
  nowIso: string,
  snapshotHash: string | null
): ActiveRunState {
  const history = [...active.history];
  if (active.phase === "self_verifying") {
    history.push({
      timestamp: nowIso,
      from: "self_verifying",
      to: "checkpointed",
      actor: "maker",
      reason: "pre-review checkpoint",
      iteration: active.iteration
    });
  }
  history.push({
    timestamp: nowIso,
    from: "checkpointed",
    to: "awaiting_review",
    actor: "maker",
    reason: "submitted for independent review",
    iteration: active.iteration
  });
  return {
    ...active,
    phase: "awaiting_review",
    ownerRole: "evaluator",
    updatedAt: nowIso,
    snapshotHash,
    history
  };
}

export function buildTransitionedRun(
  active: ActiveRunState,
  targetPhase: ExecutionPhase,
  actor: ActorRole,
  reason: string,
  nowIso: string
): ActiveRunState {
  const startingNextRetry =
    active.phase === "retrying" && (targetPhase === "planning" || targetPhase === "implementing");
  const nextIteration = startingNextRetry ? active.iteration + 1 : active.iteration;
  const nextIterationId = startingNextRetry ? `${active.featureId}-iter-${nextIteration}` : active.iterationId;
  return {
    ...active,
    iteration: nextIteration,
    iterationId: nextIterationId,
    snapshotHash: startingNextRetry ? null : active.snapshotHash,
    phase: targetPhase,
    ownerRole: deriveOwnerRole(targetPhase, active.ownerRole),
    updatedAt: nowIso,
    history: [
      ...active.history,
      { timestamp: nowIso, from: active.phase, to: targetPhase, actor, reason, iteration: nextIteration }
    ]
  };
}
