import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isPidAlive } from "./atomic-fs.js";
import { HarnessError } from "./errors.js";

export const DEFAULT_LOCK_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_CORRUPT_GRACE_MS = 2_000;

export interface LockRecord {
  readonly schemaVersion: "2.0.0";
  readonly lockId: string;
  readonly pid: number;
  readonly hostname: string;
  readonly runId: string | null;
  readonly featureId: string | null;
  readonly acquiredAt: string;
  readonly heartbeatAt: string;
  readonly ttlMs: number;
}

export interface LockInspection {
  readonly present: boolean;
  readonly stale: boolean;
  readonly corrupt: boolean;
  readonly reason: string | null;
  readonly record: LockRecord | null;
}

export interface LockCheckOptions {
  readonly now?: () => number;
  readonly pidChecker?: (pid: number) => boolean;
  readonly corruptGraceMs?: number;
}

export function getLockPath(repoRoot: string): string {
  return path.join(repoRoot, ".harness", "lock.json");
}

export function inspectWorkspaceLock(
  repoRoot: string,
  options: LockCheckOptions = {}
): LockInspection {
  const lockPath = getLockPath(repoRoot);
  const nowFn = options.now ?? Date.now;
  const pidChecker = options.pidChecker ?? isPidAlive;
  const corruptGraceMs = options.corruptGraceMs ?? DEFAULT_CORRUPT_GRACE_MS;

  let stat: fs.Stats;
  let raw: string;
  try {
    stat = fs.statSync(lockPath);
    raw = fs.readFileSync(lockPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { present: false, stale: false, corrupt: false, reason: null, record: null };
    }
    throw new HarnessError("ERR_LOCK_CORRUPT", `Unable to inspect lock: ${lockPath}`, {
      cause: err instanceof Error ? err.message : String(err)
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return classifyUnparseableLock(nowFn(), stat.mtimeMs, corruptGraceMs, "corrupt_lock_json");
  }
  if (!isValidLockRecord(parsed)) {
    return classifyUnparseableLock(nowFn(), stat.mtimeMs, corruptGraceMs, "invalid_lock_schema");
  }

  const ageMs = nowFn() - Date.parse(parsed.heartbeatAt);
  if (!Number.isFinite(ageMs) || ageMs > parsed.ttlMs) {
    return { present: true, stale: true, corrupt: false, reason: "ttl_expired", record: parsed };
  }
  if (parsed.hostname === os.hostname() && !pidChecker(parsed.pid)) {
    return { present: true, stale: true, corrupt: false, reason: "owner_pid_dead", record: parsed };
  }
  return { present: true, stale: false, corrupt: false, reason: null, record: parsed };
}

function classifyUnparseableLock(
  nowMs: number,
  mtimeMs: number,
  graceMs: number,
  corruptReason: string
): LockInspection {
  if (nowMs - mtimeMs < graceMs) {
    return { present: true, stale: false, corrupt: false, reason: "initializing", record: null };
  }
  return { present: true, stale: true, corrupt: true, reason: corruptReason, record: null };
}

function isValidLockRecord(value: unknown): value is LockRecord {
  if (!value || typeof value !== "object") {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.lockId === "string" &&
    v.lockId.length > 0 &&
    typeof v.pid === "number" &&
    Number.isInteger(v.pid) &&
    typeof v.hostname === "string" &&
    typeof v.acquiredAt === "string" &&
    typeof v.heartbeatAt === "string" &&
    typeof v.ttlMs === "number" &&
    v.ttlMs > 0
  );
}
