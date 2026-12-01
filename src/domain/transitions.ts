import { HarnessError } from "../shared/errors.js";
import type { ActorRole, ExecutionPhase, FeatureStatus } from "./types.js";

export const VALID_FEATURE_STATUSES: ReadonlySet<FeatureStatus> = new Set([
  "pending",
  "pending-review",
  "failed",
  "pass"
]);

export const VALID_ACTOR_ROLES: ReadonlySet<ActorRole> = new Set([
  "maker",
  "evaluator",
  "runtime",
  "human"
]);

export const VALID_EXECUTION_PHASES: ReadonlySet<ExecutionPhase> = new Set([
  "idle",
  "bootstrap",
  "planning",
  "implementing",
  "self_verifying",
  "checkpointed",
  "awaiting_review",
  "under_review",
  "quality_gate",
  "retrying",
  "recovering",
  "escalated",
  "final_verifying",
  "completed"
]);

export const ALLOWED_PHASE_TRANSITIONS: Readonly<Record<ExecutionPhase, ReadonlySet<ExecutionPhase>>> = {
  idle: new Set(["bootstrap", "planning"]),
  bootstrap: new Set(["planning", "recovering", "escalated"]),
  planning: new Set(["implementing", "recovering", "escalated"]),
  implementing: new Set(["self_verifying", "recovering", "escalated"]),
  self_verifying: new Set(["implementing", "checkpointed", "recovering", "escalated"]),
  checkpointed: new Set(["awaiting_review", "recovering", "escalated"]),
  awaiting_review: new Set(["under_review", "recovering", "escalated"]),
  under_review: new Set(["quality_gate", "recovering", "escalated"]),
  quality_gate: new Set(["final_verifying", "retrying", "recovering", "escalated"]),
  retrying: new Set(["planning", "implementing", "escalated"]),
  recovering: new Set(["planning", "implementing", "self_verifying", "checkpointed", "awaiting_review", "under_review", "quality_gate", "escalated"]),
  escalated: new Set(["recovering", "retrying", "idle"]),
  final_verifying: new Set(["completed", "recovering", "escalated"]),
  completed: new Set(["idle"])
};

export const ALLOWED_FEATURE_STATUS_TRANSITIONS: Readonly<Record<FeatureStatus, ReadonlySet<FeatureStatus>>> = {
  pending: new Set(["pending-review"]),
  "pending-review": new Set(["pass", "failed"]),
  failed: new Set(["pending-review"]),
  pass: new Set([])
};

const MAKER_PROTECTED_TARGETS: ReadonlySet<ExecutionPhase> = new Set([
  "under_review",
  "quality_gate",
  "retrying",
  "final_verifying",
  "completed"
]);

const MAKER_LOCKED_SOURCES: ReadonlySet<ExecutionPhase> = new Set([
  "awaiting_review",
  "under_review",
  "quality_gate",
  "recovering",
  "final_verifying",
  "completed",
  "escalated"
]);

export function isExecutionPhase(value: string): value is ExecutionPhase {
  return VALID_EXECUTION_PHASES.has(value as ExecutionPhase);
}

export function isFeatureStatus(value: string): value is FeatureStatus {
  return VALID_FEATURE_STATUSES.has(value as FeatureStatus);
}

export function isActorRole(value: string): value is ActorRole {
  return VALID_ACTOR_ROLES.has(value as ActorRole);
}

export function isLegalPhaseTransition(from: ExecutionPhase, to: ExecutionPhase): boolean {
  return ALLOWED_PHASE_TRANSITIONS[from].has(to);
}

export function assertLegalPhaseTransition(
  from: ExecutionPhase,
  to: ExecutionPhase,
  actor: ActorRole
): void {
  if (!isLegalPhaseTransition(from, to)) {
    throw new HarnessError(
      "ERR_ILLEGAL_TRANSITION",
      `Illegal phase transition: ${from} -> ${to}`,
      { from, to, actor, allowedTargets: [...ALLOWED_PHASE_TRANSITIONS[from]] }
    );
  }
  if (actor === "maker" && to === "awaiting_review") {
    throw new HarnessError(
      "ERR_ILLEGAL_TRANSITION",
      "Maker cannot transition directly to 'awaiting_review'; use submitForReview() / 'harness submit'",
      { from, to, actor }
    );
  }
  if (actor === "maker" && MAKER_LOCKED_SOURCES.has(from)) {
    throw new HarnessError(
      "ERR_SELF_APPROVAL_FORBIDDEN",
      `Maker role cannot transition out of protected phase '${from}'`,
      { from, to, actor }
    );
  }
  if (actor === "maker" && MAKER_PROTECTED_TARGETS.has(to)) {
    throw new HarnessError(
      "ERR_SELF_APPROVAL_FORBIDDEN",
      `Maker role cannot transition directly to protected phase '${to}'`,
      { from, to, actor }
    );
  }
}

export function assertLegalFeatureStatusTransition(
  from: FeatureStatus,
  to: FeatureStatus,
  actor: ActorRole
): void {
  if (from === "pending" && to === "pass") {
    throw new HarnessError(
      "ERR_DIRECT_PASS_FORBIDDEN",
      "Direct transition from 'pending' to 'pass' is forbidden",
      { from, to, actor }
    );
  }
  if (!ALLOWED_FEATURE_STATUS_TRANSITIONS[from].has(to)) {
    throw new HarnessError(
      "ERR_ILLEGAL_TRANSITION",
      `Illegal feature status transition: ${from} -> ${to}`,
      { from, to, actor }
    );
  }
  if ((to === "pass" || (from === "pending-review" && to === "failed")) && actor !== "evaluator" && actor !== "runtime") {
    throw new HarnessError(
      "ERR_SELF_APPROVAL_FORBIDDEN",
      `Only an independent evaluator via quality gate may transition '${from}' -> '${to}'`,
      { from, to, actor }
    );
  }
}
