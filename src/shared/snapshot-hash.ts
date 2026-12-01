import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { HarnessError } from "./errors.js";
import { assertSafeRelativePath, isWithinDirectory } from "./path-guard.js";

const ROOT_EXCLUDED_DIRS = new Set([
  "dist",
  "build",
  "coverage",
  "evaluations",
  ".harness"
]);

const ANYWHERE_EXCLUDED_DIRS = new Set([".git", "node_modules"]);

const EXCLUDED_ROOT_FILES = new Set([
  "evaluation-request.md",
  "evaluation-report.md",
  "feature_list.json",
  "loop-state.md",
  "progress.md",
  "session-handoff.md",
  "quality-document.md",
  "clean-state-checklist.md"
]);

export interface SourceSnapshot {
  readonly snapshotHash: string;
  readonly fileCount: number;
  readonly files: string[];
  readonly gitHead: string | null;
}

export function computeSourceSnapshot(
  repoRoot: string,
  explicitFiles?: readonly string[]
): SourceSnapshot {
  const rootResolved = path.resolve(repoRoot);
  const rootReal = fs.realpathSync(rootResolved);
  const relFiles = explicitFiles
    ? [...new Set(explicitFiles.map((f) => assertSafeRelativePath(f)))].sort()
    : collectSourceFiles(rootResolved, "");

  const hasher = crypto.createHash("sha256");
  const hashedFiles: string[] = [];

  for (const rel of relFiles) {
    const full = path.join(rootResolved, rel);
    if (!fs.existsSync(full)) {
      continue;
    }
    const lstat = fs.lstatSync(full);
    if (!lstat.isFile()) {
      continue;
    }
    const fileReal = fs.realpathSync(full);
    if (!isWithinDirectory(rootReal, fileReal)) {
      throw new HarnessError("ERR_PATH_CONTAINMENT", `Snapshot file escapes repository root: ${rel}`, { rel });
    }
    const buf = fs.readFileSync(full);
    hasher.update(`FILE:${Buffer.byteLength(rel, "utf8")}:${rel}:${buf.length}:`);
    hasher.update(buf);
    hasher.update("\n");
    hashedFiles.push(rel);
  }

  return {
    snapshotHash: `sha256:${hasher.digest("hex")}`,
    fileCount: hashedFiles.length,
    files: hashedFiles,
    gitHead: readGitHead(rootResolved)
  };
}

function collectSourceFiles(rootResolved: string, relDir: string): string[] {
  const currentDir = relDir ? path.join(rootResolved, relDir) : rootResolved;
  if (!fs.existsSync(currentDir)) {
    return [];
  }
  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  );
  const results: string[] = [];
  for (const entry of entries) {
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (ANYWHERE_EXCLUDED_DIRS.has(entry.name)) {
        continue;
      }
      if (!relDir && ROOT_EXCLUDED_DIRS.has(entry.name)) {
        continue;
      }
      results.push(...collectSourceFiles(rootResolved, rel));
    } else if (entry.isFile()) {
      if (!relDir && EXCLUDED_ROOT_FILES.has(entry.name)) {
        continue;
      }
      results.push(rel);
    }
  }
  return results;
}

function readGitHead(repoRoot: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8"
    });
    const trimmed = out.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}
