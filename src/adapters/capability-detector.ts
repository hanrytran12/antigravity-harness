import { SCHEMA_VERSION, type ActiveRunState, type FeatureRecord } from "../domain/types.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath } from "../shared/path-guard.js";
import type {
  CheckerExecutor,
  CheckerInputPacket,
  DelegationMode,
  PlatformCapabilities
} from "./platform-adapter.js";

const VALID_ISOLATION = new Set(["inherit", "branch", "share", "unknown"]);
const SAFE_FEATURE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export interface AntigravityAdapterConfig {
  readonly executor?: CheckerExecutor;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly nativeSubagentToolDeclared?: boolean;
  readonly workspaceIsolation?: "inherit" | "branch" | "share" | "unknown";
  readonly defaultTimeoutMs?: number;
  readonly now?: () => number;
}

export function detectAntigravityCapabilities(
  config: AntigravityAdapterConfig = {}
): PlatformCapabilities {
  const env = config.env ?? process.env;
  const declaredTools = (env.ANTIGRAVITY_AGENT_TOOLS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const agentLayerSubagentToolDeclared =
    config.nativeSubagentToolDeclared ??
    (declaredTools.includes("invoke_subagent") || env.ANTIGRAVITY_SUBAGENT_AVAILABLE === "1");
  const programmaticExecutorAvailable = typeof config.executor === "function";
  const platform: "antigravity" | "generic" =
    agentLayerSubagentToolDeclared || env.ANTIGRAVITY_RUNTIME === "1" ? "antigravity" : "generic";

  let mode: DelegationMode = "manual_fresh_session";
  const notes: string[] = [];
  if (programmaticExecutorAvailable) {
    mode = "programmatic";
    notes.push("Using explicitly provided CheckerExecutor bridge.");
  } else if (agentLayerSubagentToolDeclared) {
    mode = "agent_assisted";
    notes.push("Antigravity invoke_subagent is declared at the agent tool layer; Node.js cannot invoke it directly.");
    notes.push("Use CheckerInputPacket with invoke_subagent (checker-prompt.md + fresh context), then run 'harness gate'.");
  } else {
    notes.push("No programmatic CheckerExecutor or Antigravity subagent tool detected.");
    notes.push("Manual fresh-session fallback required; Maker self-evaluation is strictly prohibited.");
  }

  const envIso = env.ANTIGRAVITY_WORKSPACE_ISOLATION?.trim();
  const workspaceIsolation =
    config.workspaceIsolation ??
    (envIso && VALID_ISOLATION.has(envIso)
      ? (envIso as "inherit" | "branch" | "share" | "unknown")
      : platform === "antigravity"
        ? "inherit"
        : "unknown");

  return {
    platform,
    mode,
    programmaticExecutorAvailable,
    agentLayerSubagentToolDeclared,
    supportsFreshContext: programmaticExecutorAvailable || agentLayerSubagentToolDeclared,
    workspaceIsolation,
    notes
  };
}

export function buildCheckerInputPacket(input: {
  readonly run: ActiveRunState;
  readonly feature: FeatureRecord;
  readonly modifiedFiles?: readonly string[];
  readonly planPath?: string;
}): CheckerInputPacket {
  const { run, feature } = input;
  if (run.featureId !== feature.id) {
    throw new HarnessError(
      "ERR_STATE_INCONSISTENT",
      `Run featureId '${run.featureId}' does not match feature '${feature.id}'`,
      { runFeatureId: run.featureId, featureId: feature.id }
    );
  }
  if (!run.snapshotHash || !run.snapshotHash.trim()) {
    throw new HarnessError("ERR_SNAPSHOT_STALE", "Cannot build checker handoff packet without a bound snapshotHash");
  }
  if (!SAFE_FEATURE_ID_RE.test(feature.id)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Unsafe feature id rejected: '${feature.id}'`, {
      featureId: feature.id
    });
  }
  const expectedRecordPath = assertSafeRelativePath(
    `evaluations/evaluation-record-${feature.id}-iter-${run.iteration}.json`,
    "evaluations"
  );
  const expectedReportPath = assertSafeRelativePath(
    `evaluations/evaluation-report-${feature.id}-iter-${run.iteration}.md`,
    "evaluations"
  );
  const requiredInputFiles = [
    "evaluation-request.md",
    "feature_list.json",
    "evaluator-rubric.md",
    "clean-state-checklist.md",
    "docs/ARCHITECTURE.md",
    "docs/PRODUCT.md",
    "docs/RELIABILITY.md"
  ];
  if (input.planPath) {
    requiredInputFiles.push(assertSafeRelativePath(input.planPath));
  }
  const safeModified = (input.modifiedFiles ?? []).map((f) => assertSafeRelativePath(f));
  return {
    schemaVersion: SCHEMA_VERSION,
    featureId: feature.id,
    featureName: feature.name,
    runId: run.runId,
    iteration: run.iteration,
    iterationId: run.iterationId,
    snapshotHash: run.snapshotHash,
    freshContextRequired: true,
    makerHistoryIncluded: false,
    checkerPromptPath: "checker-prompt.md",
    expectedRecordPath,
    expectedReportPath,
    requiredInputFiles,
    modifiedFiles: safeModified
  };
}

export function buildFallbackInstructions(mode: DelegationMode, packet: CheckerInputPacket): string[] {
  if (mode === "agent_assisted") {
    return [
      "Invoke an independent Checker via Antigravity invoke_subagent with checker-prompt.md as SystemPrompt in a fresh context.",
      `Provide only packet.requiredInputFiles and packet.modifiedFiles (snapshotHash=${packet.snapshotHash}).`,
      `Require outputs at '${packet.expectedReportPath}' and '${packet.expectedRecordPath}', then run 'harness gate ${packet.expectedRecordPath}'.`
    ];
  }
  return [
    "Start a fresh Antigravity conversation (no Maker history) with checker-prompt.md and evaluation-request.md.",
    `Have the independent Evaluator verify snapshot '${packet.snapshotHash}' and write '${packet.expectedReportPath}' + '${packet.expectedRecordPath}'.`,
    `Do NOT self-evaluate. Run 'harness gate ${packet.expectedRecordPath}' once independent evaluation finishes.`
  ];
}
