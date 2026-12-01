import { HarnessError, isHarnessError } from "../shared/errors.js";
import { resolveContainedEvaluationFile } from "../shared/path-guard.js";
import {
  buildCheckerInputPacket,
  buildFallbackInstructions,
  detectAntigravityCapabilities,
  type AntigravityAdapterConfig
} from "./capability-detector.js";
import type {
  CheckerExecutor,
  CheckerInputPacket,
  CheckerInvocationOutcome,
  PlatformAdapter,
  PlatformCapabilities
} from "./platform-adapter.js";

export { buildCheckerInputPacket, detectAntigravityCapabilities, type AntigravityAdapterConfig };

export const DEFAULT_CHECKER_TIMEOUT_MS = 5 * 60 * 1000;

export class AntigravityRuntimeAdapter implements PlatformAdapter {
  private readonly repoRoot: string;
  private readonly config: AntigravityAdapterConfig;
  private readonly now: () => number;

  public constructor(repoRoot: string, config: AntigravityAdapterConfig = {}) {
    this.repoRoot = repoRoot;
    this.config = config;
    this.now = config.now ?? Date.now;
  }

  public detectCapabilities(): PlatformCapabilities {
    return detectAntigravityCapabilities(this.config);
  }

  public async invokeChecker(
    packet: CheckerInputPacket,
    options: { readonly timeoutMs?: number } = {}
  ): Promise<CheckerInvocationOutcome> {
    if (!packet.snapshotHash || !packet.snapshotHash.trim()) {
      throw new HarnessError("ERR_SNAPSHOT_STALE", "CheckerInputPacket missing snapshotHash");
    }
    const caps = this.detectCapabilities();
    const startMs = this.now();
    const startedAt = new Date(startMs).toISOString();

    if (!this.config.executor) {
      const finishedMs = this.now();
      return {
        status: "fallback_required",
        mode: caps.mode,
        invocationId: null,
        startedAt,
        finishedAt: new Date(finishedMs).toISOString(),
        durationMs: Math.max(0, finishedMs - startMs),
        recordPath: null,
        reportPath: null,
        errorCode: "ERR_ADAPTER_UNAVAILABLE",
        errorMessage: `Programmatic Checker execution unavailable (mode=${caps.mode}); explicit independent handoff required`,
        handoffPacket: packet,
        fallbackInstructions: buildFallbackInstructions(caps.mode, packet)
      };
    }

    const timeoutMs = options.timeoutMs ?? this.config.defaultTimeoutMs ?? DEFAULT_CHECKER_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new HarnessError("ERR_CLI_USAGE", `Invalid checker timeoutMs: ${timeoutMs}`);
    }

    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const response = await new Promise<Awaited<ReturnType<CheckerExecutor>>>((resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new Error(`Checker invocation timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        this.config.executor!({
          repoRoot: this.repoRoot,
          packet,
          timeoutMs,
          signal: controller.signal
        }).then(resolve, reject);
      });

      const finishedMs = this.now();
      const finishedAt = new Date(finishedMs).toISOString();
      const durationMs = Math.max(0, finishedMs - startMs);

      if (!response.ok) {
        return {
          status: "failed",
          mode: caps.mode,
          invocationId: response.invocationId,
          startedAt,
          finishedAt,
          durationMs,
          recordPath: null,
          reportPath: null,
          errorCode: "ERR_QUALITY_GATE_FAILED",
          errorMessage: response.errorMessage ?? "Checker execution reported failure",
          handoffPacket: packet,
          fallbackInstructions: null
        };
      }

      const recordPath = response.recordPath ?? packet.expectedRecordPath;
      const reportPath = response.reportPath ?? packet.expectedReportPath;
      try {
        resolveContainedEvaluationFile(this.repoRoot, recordPath);
        resolveContainedEvaluationFile(this.repoRoot, reportPath);
      } catch (err) {
        return {
          status: "missing_output",
          mode: caps.mode,
          invocationId: response.invocationId,
          startedAt,
          finishedAt,
          durationMs,
          recordPath: null,
          reportPath: null,
          errorCode: isHarnessError(err) ? err.code : "ERR_QUALITY_GATE_FAILED",
          errorMessage: err instanceof Error ? err.message : "Expected evaluation artifacts missing or invalid",
          handoffPacket: packet,
          fallbackInstructions: null
        };
      }

      return {
        status: "completed",
        mode: caps.mode,
        invocationId: response.invocationId,
        startedAt,
        finishedAt,
        durationMs,
        recordPath,
        reportPath,
        errorCode: null,
        errorMessage: null,
        handoffPacket: packet,
        fallbackInstructions: null
      };
    } catch (err) {
      const finishedMs = this.now();
      return {
        status: timedOut ? "timeout" : "failed",
        mode: caps.mode,
        invocationId: null,
        startedAt,
        finishedAt: new Date(finishedMs).toISOString(),
        durationMs: Math.max(0, finishedMs - startMs),
        recordPath: null,
        reportPath: null,
        errorCode: timedOut ? "ERR_TIMEOUT" : isHarnessError(err) ? err.code : "ERR_QUALITY_GATE_FAILED",
        errorMessage: err instanceof Error ? err.message : String(err),
        handoffPacket: packet,
        fallbackInstructions: null
      };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
