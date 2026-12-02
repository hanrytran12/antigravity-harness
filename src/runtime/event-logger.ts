import * as fs from "node:fs";
import * as path from "node:path";
import { SCHEMA_VERSION, type ActiveRunState, type ActorRole } from "../domain/types.js";
import { generateId } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import { redactValue } from "../shared/redactor.js";
import { withWorkspaceLock, type AcquireLockOptions } from "../shared/workspace-lock.js";
import {
  SAFE_RUN_ID_RE,
  assertRegularNonSymlinkOrMissing,
  ensureContainedHarnessDir,
  isValidRuntimeEvent,
  scanEventRunIds,
  type NewRuntimeEventInput,
  type RuntimeEvent,
  type RuntimeEventOutcome,
  type RuntimeEventType
} from "./event-fs.js";
import { requireActiveRun } from "./run-helpers.js";
import { loadRuntimeState } from "./state-store.js";

export type { NewRuntimeEventInput, RuntimeEvent, RuntimeEventOutcome, RuntimeEventType };

export function assertSafeRunId(runId: string): string {
  if (typeof runId !== "string" || !SAFE_RUN_ID_RE.test(runId)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Unsafe runId for event log path: '${String(runId)}'`);
  }
  return runId;
}

export function getActiveEventsDir(repoRoot: string): string {
  return path.join(repoRoot, ".harness", "events");
}

export function getArchivedEventsDir(repoRoot: string): string {
  return path.join(repoRoot, ".harness", "archive", "events");
}

export function ensureEventLogWritable(repoRoot: string, runId: string): string {
  const safeRunId = assertSafeRunId(runId);
  const eventsDir = ensureContainedHarnessDir(repoRoot, [".harness", "events"], false);
  const filePath = path.join(eventsDir, `run-${safeRunId}.jsonl`);
  assertRegularNonSymlinkOrMissing(filePath);
  return filePath;
}

export function appendRuntimeEvent(repoRoot: string, input: NewRuntimeEventInput): RuntimeEvent {
  const safeRunId = assertSafeRunId(input.runId);
  const eventsDir = ensureContainedHarnessDir(repoRoot, [".harness", "events"], true);
  const filePath = path.join(eventsDir, `run-${safeRunId}.jsonl`);
  assertRegularNonSymlinkOrMissing(filePath);
  const rawEvent: RuntimeEvent = {
    schemaVersion: SCHEMA_VERSION,
    eventId: generateId("evt"),
    timestamp: input.timestamp ?? new Date().toISOString(),
    runId: safeRunId,
    featureId: input.featureId,
    iteration: input.iteration,
    iterationId: input.iterationId,
    role: input.role,
    phase: input.phase,
    eventType: input.eventType,
    outcome: input.outcome,
    ...(input.command !== undefined ? { command: input.command } : {}),
    ...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
    ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    ...(input.evidenceRef !== undefined ? { evidenceRef: input.evidenceRef } : {}),
    ...(input.errorCode !== undefined ? { errorCode: input.errorCode } : {}),
    ...(input.details !== undefined ? { details: input.details } : {})
  };
  const redacted = redactValue(rawEvent);
  if (!isValidRuntimeEvent(redacted)) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Refusing to write invalid runtime event for run '${safeRunId}'`);
  }
  fs.appendFileSync(filePath, `${JSON.stringify(redacted)}\n`, "utf8");
  return redacted;
}

export function emitRunEvent(
  repoRoot: string,
  run: ActiveRunState,
  role: ActorRole,
  eventType: RuntimeEventType,
  outcome: RuntimeEventOutcome,
  extra: Partial<Pick<RuntimeEvent, "timestamp" | "command" | "exitCode" | "durationMs" | "evidenceRef" | "errorCode" | "details">> = {}
): RuntimeEvent {
  return appendRuntimeEvent(repoRoot, {
    runId: run.runId,
    featureId: run.featureId,
    iteration: run.iteration,
    iterationId: run.iterationId,
    role,
    phase: run.phase,
    eventType,
    outcome,
    ...extra
  });
}

export function recordCommandExecution(
  repoRoot: string,
  input: {
    readonly command: string;
    readonly exitCode: number;
    readonly durationMs?: number;
    readonly role?: ActorRole;
    readonly output?: string;
    readonly evidenceRef?: string;
    readonly now?: () => number;
    readonly lockOptions?: AcquireLockOptions;
  }
): RuntimeEvent {
  const nowFn = input.now ?? Date.now;
  return withWorkspaceLock(repoRoot, { ...input.lockOptions, now: nowFn }, () => {
    const active = requireActiveRun(loadRuntimeState(repoRoot));
    ensureEventLogWritable(repoRoot, active.runId);
    return emitRunEvent(repoRoot, active, input.role ?? "maker", "command_executed", input.exitCode === 0 ? "ok" : "fail", {
      timestamp: new Date(nowFn()).toISOString(),
      command: input.command,
      exitCode: input.exitCode,
      durationMs: input.durationMs,
      evidenceRef: input.evidenceRef,
      details: input.output !== undefined ? { output: input.output } : undefined
    });
  });
}

export function readRunEvents(repoRoot: string, runId: string): RuntimeEvent[] {
  const safeRunId = assertSafeRunId(runId);
  const archivedPath = path.join(ensureContainedHarnessDir(repoRoot, [".harness", "archive", "events"], false), `run-${safeRunId}.jsonl`);
  const activePath = path.join(ensureContainedHarnessDir(repoRoot, [".harness", "events"], false), `run-${safeRunId}.jsonl`);
  const events: RuntimeEvent[] = [];
  for (const filePath of [archivedPath, activePath]) {
    if (!assertRegularNonSymlinkOrMissing(filePath)) continue;
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (let idx = 0; idx < lines.length; idx += 1) {
      let parsed: unknown;
      try { parsed = JSON.parse(lines[idx] ?? ""); } catch (err) {
        throw new HarnessError("ERR_SCHEMA_INVALID", `Corrupt JSONL line ${idx + 1} in ${path.basename(filePath)}`, {
          cause: err instanceof Error ? err.message : String(err)
        });
      }
      if (!isValidRuntimeEvent(parsed) || parsed.runId !== safeRunId) {
        throw new HarnessError("ERR_SCHEMA_INVALID", `Invalid or mismatched runtime event at line ${idx + 1} of ${path.basename(filePath)}`);
      }
      events.push(parsed);
    }
  }
  return events;
}

export function listEventRuns(repoRoot: string): { readonly active: string[]; readonly archived: string[] } {
  const activeDir = ensureContainedHarnessDir(repoRoot, [".harness", "events"], false);
  const archivedDir = ensureContainedHarnessDir(repoRoot, [".harness", "archive", "events"], false);
  return { active: scanEventRunIds(activeDir), archived: scanEventRunIds(archivedDir) };
}

export function archiveCompletedRunEvents(
  repoRoot: string,
  options: { readonly runId?: string; readonly lockOptions?: AcquireLockOptions } = {}
): { readonly archivedRunIds: string[]; readonly skippedActiveRunId: string | null } {
  return withWorkspaceLock(repoRoot, options.lockOptions ?? {}, () => {
    const activeRunId = loadRuntimeState(repoRoot).activeRun?.runId ?? null;
    if (options.runId !== undefined) {
      const target = assertSafeRunId(options.runId);
      if (activeRunId && target === activeRunId) {
        throw new HarnessError("ERR_CONCURRENT_FEATURE", `Cannot archive event log for active run '${target}'`);
      }
    }
    const activeDir = ensureContainedHarnessDir(repoRoot, [".harness", "events"], false);
    const candidates = options.runId ? [assertSafeRunId(options.runId)] : scanEventRunIds(activeDir);
    const archivedRunIds: string[] = [];
    let skippedActiveRunId: string | null = null;
    for (const runId of candidates) {
      if (activeRunId && runId === activeRunId) { skippedActiveRunId = runId; continue; }
      const src = path.join(activeDir, `run-${runId}.jsonl`);
      if (!assertRegularNonSymlinkOrMissing(src)) continue;
      const archiveDir = ensureContainedHarnessDir(repoRoot, [".harness", "archive", "events"], true);
      const dest = path.join(archiveDir, `run-${runId}.jsonl`);
      const destExists = assertRegularNonSymlinkOrMissing(dest);
      if (destExists) {
        const existing = fs.readFileSync(dest, "utf8");
        const sep = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
        const payload = fs.readFileSync(src, "utf8");
        fs.appendFileSync(dest, `${sep}${payload}`, "utf8");
        fs.unlinkSync(src);
      } else {
        fs.renameSync(src, dest);
      }
      archivedRunIds.push(runId);
    }
    return { archivedRunIds, skippedActiveRunId };
  });
}
