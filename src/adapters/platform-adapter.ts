import type { HarnessErrorCode } from "../shared/errors.js";

export type DelegationMode = "programmatic" | "agent_assisted" | "manual_fresh_session";

export interface PlatformCapabilities {
  readonly platform: "antigravity" | "generic";
  readonly mode: DelegationMode;
  readonly programmaticExecutorAvailable: boolean;
  readonly agentLayerSubagentToolDeclared: boolean;
  readonly supportsFreshContext: boolean;
  readonly workspaceIsolation: "inherit" | "branch" | "share" | "unknown";
  readonly notes: string[];
}

export interface CheckerInputPacket {
  readonly schemaVersion: "2.0.0";
  readonly featureId: string;
  readonly featureName: string;
  readonly runId: string;
  readonly iteration: number;
  readonly iterationId: string;
  readonly snapshotHash: string;
  readonly freshContextRequired: true;
  readonly makerHistoryIncluded: false;
  readonly checkerPromptPath: string;
  readonly expectedRecordPath: string;
  readonly expectedReportPath: string;
  readonly requiredInputFiles: string[];
  readonly modifiedFiles: string[];
}

export interface CheckerExecutionRequest {
  readonly repoRoot: string;
  readonly packet: CheckerInputPacket;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export interface CheckerExecutionResponse {
  readonly ok: boolean;
  readonly invocationId: string | null;
  readonly recordPath?: string;
  readonly reportPath?: string;
  readonly errorMessage?: string;
}

export type CheckerExecutor = (
  request: CheckerExecutionRequest
) => Promise<CheckerExecutionResponse>;

export type CheckerInvocationStatus =
  | "completed"
  | "failed"
  | "timeout"
  | "missing_output"
  | "fallback_required";

export interface CheckerInvocationOutcome {
  readonly status: CheckerInvocationStatus;
  readonly mode: DelegationMode;
  readonly invocationId: string | null;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly recordPath: string | null;
  readonly reportPath: string | null;
  readonly errorCode: HarnessErrorCode | null;
  readonly errorMessage: string | null;
  readonly handoffPacket: CheckerInputPacket;
  readonly fallbackInstructions: string[] | null;
}

export interface PlatformAdapter {
  detectCapabilities(): PlatformCapabilities;
  invokeChecker(
    packet: CheckerInputPacket,
    options?: { readonly timeoutMs?: number }
  ): Promise<CheckerInvocationOutcome>;
}
