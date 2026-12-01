import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { HarnessError } from "./errors.js";

export function ensureDirSync(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function generateId(prefix: string): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(4).toString("hex");
  return `${prefix}-${stamp}-${rand}`;
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EPERM") {
      return true;
    }
    return false;
  }
}

export function readJsonSync<T>(filePath: string): T {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Unable to read JSON file: ${filePath}`, {
      filePath,
      cause: err instanceof Error ? err.message : String(err)
    });
  }
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Malformed JSON in ${filePath}`, {
      filePath,
      cause: err instanceof Error ? err.message : String(err)
    });
  }
}

export function writeTextAtomicSync(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  ensureDirSync(dir);
  const tmpName = `.tmp-${base}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  const tmpPath = path.join(dir, tmpName);
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, "wx", 0o644);
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    renameWithRetrySync(tmpPath, filePath);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // best-effort cleanup
      }
    }
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // best-effort cleanup
      }
    }
    throw new HarnessError("ERR_IO_ATOMIC_WRITE", `Atomic write failed for ${filePath}`, {
      filePath,
      cause: err instanceof Error ? err.message : String(err)
    });
  }
}

export function writeJsonAtomicSync(filePath: string, data: unknown): void {
  const normalized = `${JSON.stringify(data, null, 2)}\n`;
  writeTextAtomicSync(filePath, normalized);
}

function renameWithRetrySync(src: string, dst: string): void {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.renameSync(src, dst);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const transient = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!transient || attempt === maxAttempts) {
        throw err;
      }
    }
  }
}
