import * as fs from "node:fs";
import * as path from "node:path";
import { SCHEMA_VERSION, type ActorRole, type ExecutionPhase } from "../domain/types.js";
import { isActorRole, isExecutionPhase } from "../domain/transitions.js";
import { HarnessError } from "../shared/errors.js";
import { isWithinDirectory } from "../shared/path-guard.js";

export const SAFE_RUN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export type RuntimeEventType =
  | "run_started"
  | "phase_transition"
  | "feature_submitted"
  | "checker_invoked"
  | "checker_result"
  | "quality_gate_verdict"
  | "retry_recorded"
  | "recovery_action"
  | "scope_approved"
  | "escalation"
  | "command_executed"
  | "run_completed";

export type RuntimeEventOutcome = "ok" | "fail" | "retry" | "escalated" | "fallback";

export interface RuntimeEvent {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly eventId: string;
  readonly timestamp: string;
  readonly runId: string;
  readonly featureId: string;
  readonly iteration: number;
  readonly iterationId: string;
  readonly role: ActorRole;
  readonly phase: ExecutionPhase;
  readonly eventType: RuntimeEventType;
  readonly outcome: RuntimeEventOutcome;
  readonly command?: string;
  readonly exitCode?: number;
  readonly durationMs?: number;
  readonly evidenceRef?: string;
  readonly errorCode?: string;
  readonly details?: Record<string, unknown>;
}

export type NewRuntimeEventInput = Omit<RuntimeEvent, "schemaVersion" | "eventId" | "timestamp"> & {
  readonly timestamp?: string;
};

const VALID_EVENT_TYPES: ReadonlySet<RuntimeEventType> = new Set([
  "run_started", "phase_transition", "feature_submitted", "checker_invoked",
  "checker_result", "quality_gate_verdict", "retry_recorded", "recovery_action",
  "scope_approved", "escalation", "command_executed", "run_completed"
]);

const VALID_OUTCOMES: ReadonlySet<RuntimeEventOutcome> = new Set([
  "ok", "fail", "retry", "escalated", "fallback"
]);

export function ensureContainedHarnessDir(repoRoot: string, segments: readonly string[], create: boolean): string {
  const rootResolved = path.resolve(repoRoot);
  const rootReal = fs.realpathSync(rootResolved);
  let cursor = rootResolved;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    let stat: fs.Stats | null = null;
    try { stat = fs.lstatSync(cursor); } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (stat) {
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new HarnessError("ERR_PATH_CONTAINMENT", `Harness directory '${seg}' cannot be a symlink or non-directory`);
      }
      if (!isWithinDirectory(rootReal, fs.realpathSync(cursor))) {
        throw new HarnessError("ERR_PATH_CONTAINMENT", `Harness directory '${seg}' escapes repository root`);
      }
    } else if (create) {
      fs.mkdirSync(cursor);
    } else {
      return path.join(rootResolved, ...segments);
    }
  }
  return cursor;
}

export function assertRegularNonSymlinkOrMissing(filePath: string): boolean {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new HarnessError("ERR_PATH_CONTAINMENT", `Event log path must be a regular non-symlink file: ${path.basename(filePath)}`);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

export function scanEventRunIds(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const ids: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const match = /^run-([a-zA-Z0-9][a-zA-Z0-9_-]*)\.jsonl$/.exec(entry.name);
    if (match?.[1]) ids.push(match[1]);
  }
  return ids.sort();
}

export function isValidRuntimeEvent(value: unknown): value is RuntimeEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const e = value as Record<string, unknown>;
  const coreValid =
    e.schemaVersion === SCHEMA_VERSION &&
    typeof e.eventId === "string" && e.eventId.length > 0 &&
    typeof e.timestamp === "string" && Number.isFinite(Date.parse(e.timestamp)) &&
    typeof e.runId === "string" && SAFE_RUN_ID_RE.test(e.runId) &&
    typeof e.featureId === "string" && e.featureId.length > 0 &&
    typeof e.iteration === "number" && Number.isInteger(e.iteration) && e.iteration >= 1 &&
    typeof e.iterationId === "string" && e.iterationId.length > 0 &&
    typeof e.role === "string" && isActorRole(e.role) &&
    typeof e.phase === "string" && isExecutionPhase(e.phase) &&
    typeof e.eventType === "string" && VALID_EVENT_TYPES.has(e.eventType as RuntimeEventType) &&
    typeof e.outcome === "string" && VALID_OUTCOMES.has(e.outcome as RuntimeEventOutcome);
  if (!coreValid) return false;
  if (e.command !== undefined && typeof e.command !== "string") return false;
  if (e.exitCode !== undefined && (typeof e.exitCode !== "number" || !Number.isInteger(e.exitCode))) return false;
  if (e.durationMs !== undefined && (typeof e.durationMs !== "number" || !Number.isFinite(e.durationMs) || e.durationMs < 0)) return false;
  if (e.evidenceRef !== undefined && typeof e.evidenceRef !== "string") return false;
  if (e.errorCode !== undefined && typeof e.errorCode !== "string") return false;
  if (e.details !== undefined && (!e.details || typeof e.details !== "object" || Array.isArray(e.details))) return false;
  return true;
}
