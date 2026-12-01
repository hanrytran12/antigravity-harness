import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ensureDirSync, generateId } from "./atomic-fs.js";
import { HarnessError } from "./errors.js";
import {
  DEFAULT_CORRUPT_GRACE_MS,
  DEFAULT_LOCK_TTL_MS,
  getLockPath,
  inspectWorkspaceLock,
  type LockCheckOptions,
  type LockInspection,
  type LockRecord
} from "./lock-inspector.js";

export {
  DEFAULT_CORRUPT_GRACE_MS,
  DEFAULT_LOCK_TTL_MS,
  getLockPath,
  inspectWorkspaceLock,
  type LockCheckOptions,
  type LockInspection,
  type LockRecord
};

export interface AcquireLockOptions extends LockCheckOptions {
  readonly runId?: string | null;
  readonly featureId?: string | null;
  readonly ttlMs?: number;
}

export function acquireWorkspaceLock(
  repoRoot: string,
  options: AcquireLockOptions = {}
): { readonly lock: LockRecord; readonly recoveredStale: boolean; readonly staleReason: string | null } {
  const lockPath = getLockPath(repoRoot);
  ensureDirSync(path.dirname(lockPath));
  const nowFn = options.now ?? Date.now;
  const corruptGraceMs = options.corruptGraceMs ?? DEFAULT_CORRUPT_GRACE_MS;
  const stamp = new Date(nowFn()).toISOString();
  const record: LockRecord = {
    schemaVersion: "2.0.0",
    lockId: generateId("lock"),
    pid: process.pid,
    hostname: os.hostname(),
    runId: options.runId ?? null,
    featureId: options.featureId ?? null,
    acquiredAt: stamp,
    heartbeatAt: stamp,
    ttlMs: options.ttlMs ?? DEFAULT_LOCK_TTL_MS
  };

  let recoveredStale = false;
  let staleReason: string | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o644);
      try {
        fs.writeFileSync(fd, `${JSON.stringify(record, null, 2)}\n`, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return { lock: record, recoveredStale, staleReason };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        throw new HarnessError("ERR_IO_ATOMIC_WRITE", `Failed to acquire lock: ${lockPath}`, {
          cause: err instanceof Error ? err.message : String(err)
        });
      }
      const inspection = inspectWorkspaceLock(repoRoot, options);
      if (!inspection.present) {
        continue;
      }
      if (!inspection.stale) {
        throw new HarnessError("ERR_LOCK_HELD", "Workspace lock is actively held by another run", {
          reason: inspection.reason,
          holder: inspection.record
        });
      }
      recoveredStale = true;
      staleReason = inspection.reason;
      removeStaleLockSafely(lockPath, inspection.record?.lockId ?? null, nowFn, corruptGraceMs);
    }
  }
  throw new HarnessError("ERR_LOCK_HELD", "Contended workspace lock could not be acquired");
}

export function releaseWorkspaceLock(repoRoot: string, lockId: string): void {
  const lockPath = getLockPath(repoRoot);
  const inspection = inspectWorkspaceLock(repoRoot);
  if (!inspection.present) {
    return;
  }
  if (!inspection.record || inspection.record.lockId !== lockId) {
    throw new HarnessError("ERR_LOCK_NOT_OWNED", "Cannot release lock not owned by this run", {
      expectedLockId: lockId,
      actualLockId: inspection.record?.lockId ?? null
    });
  }
  try {
    fs.unlinkSync(lockPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
}

export function withWorkspaceLock<T>(
  repoRoot: string,
  options: AcquireLockOptions,
  fn: (lock: LockRecord, recoveredStale: boolean) => T
): T {
  const acquired = acquireWorkspaceLock(repoRoot, options);
  try {
    return fn(acquired.lock, acquired.recoveredStale);
  } finally {
    releaseWorkspaceLock(repoRoot, acquired.lock.lockId);
  }
}

function removeStaleLockSafely(
  lockPath: string,
  expectedLockId: string | null,
  nowFn: () => number,
  corruptGraceMs: number
): void {
  try {
    if (expectedLockId !== null) {
      const current = JSON.parse(fs.readFileSync(lockPath, "utf8")) as Partial<LockRecord>;
      if (current.lockId !== expectedLockId) {
        return;
      }
    } else if (nowFn() - fs.statSync(lockPath).mtimeMs < corruptGraceMs) {
      return;
    }
    fs.unlinkSync(lockPath);
  } catch {
    // concurrently removed or replaced; caller retries
  }
}
