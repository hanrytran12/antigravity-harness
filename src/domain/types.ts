export const SCHEMA_VERSION = "2.0.0" as const;

export type FeatureStatus = "pending" | "pending-review" | "failed" | "pass";

export type ExecutionPhase =
  | "idle"
  | "bootstrap"
  | "planning"
  | "implementing"
  | "self_verifying"
  | "checkpointed"
  | "awaiting_review"
  | "under_review"
  | "quality_gate"
  | "retrying"
  | "recovering"
  | "escalated"
  | "final_verifying"
  | "completed";

export type ActorRole = "maker" | "evaluator" | "runtime" | "human";

export interface FeatureRecord {
  id: string;
  name: string;
  description: string;
  status: FeatureStatus;
  priority?: string;
  dependencies?: string[];
  acceptanceCriteria?: string[];
  scopeGlobs?: string[];
  evidencePath: string | null;
  evidence: unknown;
  testedAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  loopIterations: number;
  evaluatorNotes?: string;
  lastRunId?: string | null;
  snapshotHash?: string | null;
  evaluationRecordPath?: string | null;
  [extraKey: string]: unknown;
}

export interface FeatureCatalog {
  schemaVersion?: string;
  project: string;
  description: string;
  features: FeatureRecord[];
  [extraKey: string]: unknown;
}

export interface TransitionRecord {
  readonly timestamp: string;
  readonly from: ExecutionPhase;
  readonly to: ExecutionPhase;
  readonly actor: ActorRole;
  readonly reason: string;
  readonly iteration: number;
}

export interface RetryBudgetState {
  readonly maxIterations: number;
  readonly maxSelfVerifyRetries: number;
  readonly maxInfraRetries: number;
  readonly selfVerifyAttempts: number;
  readonly infraAttempts: number;
}

export interface ActiveRunState {
  readonly runId: string;
  readonly featureId: string;
  readonly iteration: number;
  readonly iterationId: string;
  readonly ownerRole: ActorRole;
  readonly phase: ExecutionPhase;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly snapshotHash: string | null;
  readonly retryBudgets: RetryBudgetState;
  readonly history: TransitionRecord[];
  readonly lastErrorCode: string | null;
  readonly lastErrorMessage: string | null;
}

export interface RuntimeState {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly updatedAt: string;
  readonly activeRun: ActiveRunState | null;
  readonly completedRuns: ReadonlyArray<{
    readonly runId: string;
    readonly featureId: string;
    readonly outcome: "pass" | "escalated" | "aborted";
    readonly iterations: number;
    readonly finishedAt: string;
  }>;
}

export interface StateVerificationIssue {
  readonly code: string;
  readonly message: string;
}

export interface StateVerificationResult {
  readonly valid: boolean;
  readonly issues: StateVerificationIssue[];
  readonly activeFeatureId: string | null;
  readonly activePhase: ExecutionPhase;
  readonly featureCounts: Record<FeatureStatus, number>;
}
