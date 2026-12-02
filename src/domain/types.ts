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

export type FailureCategory = "implementation" | "infrastructure";

export type CheckpointStage = "pre_submit" | "pre_checker" | "post_checker" | "post_gate" | "recovery";

export interface CheckpointRecord {
  readonly checkpointId: string;
  readonly stage: CheckpointStage;
  readonly phase: ExecutionPhase;
  readonly iteration: number;
  readonly snapshotHash: string | null;
  readonly timestamp: string;
  readonly note: string;
}

export interface RetryAttemptRecord {
  readonly timestamp: string;
  readonly category: FailureCategory;
  readonly kind: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly iteration: number;
  readonly reason: string;
}

export interface ScopeExpansionApproval {
  readonly timestamp: string;
  readonly files: string[];
  readonly reason: string;
  readonly approvedBy: ActorRole;
}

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

export interface RetryBudgetOptions {
  readonly maxIterations?: number;
  readonly maxSelfVerifyRetries?: number;
  readonly maxInfraRetries?: number;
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
  readonly checkpoints?: CheckpointRecord[];
  readonly retryHistory?: RetryAttemptRecord[];
  readonly appliedVerdictKeys?: string[];
  readonly approvedScopeExpansions?: ScopeExpansionApproval[];
  readonly escalationReason?: string | null;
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
    readonly verdictKey?: string;
    readonly postGateCheckpoint?: CheckpointRecord;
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
