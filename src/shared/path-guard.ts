import * as fs from "node:fs";
import * as path from "node:path";
import { HarnessError } from "./errors.js";

export function assertSafeRelativePath(relPath: string, expectedDirPrefix?: string): string {
  if (
    !relPath ||
    relPath !== relPath.trim() ||
    relPath.includes("\0") ||
    relPath.startsWith("/") ||
    relPath.includes("\\") ||
    relPath.includes(":") ||
    path.isAbsolute(relPath)
  ) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Unsafe path rejected: '${relPath}'`, { relPath });
  }
  const segments = relPath.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Path traversal or empty segment rejected: '${relPath}'`, { relPath });
  }
  if (expectedDirPrefix !== undefined && segments[0] !== expectedDirPrefix) {
    throw new HarnessError(
      "ERR_PATH_CONTAINMENT",
      `Artifact path '${relPath}' must reside inside '${expectedDirPrefix}/'`,
      { relPath, expectedDirPrefix }
    );
  }
  return relPath;
}

export function resolveEvaluationRoot(repoRoot: string): { readonly evalRoot: string; readonly evalRootReal: string } {
  const repoRootReal = fs.realpathSync(repoRoot);
  const evalRoot = path.join(repoRoot, "evaluations");
  const evalLstat = lstatOrNull(evalRoot);
  if (!evalLstat) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", "Designated evaluations/ directory does not exist", { evalRoot });
  }
  if (evalLstat.isSymbolicLink() || !evalLstat.isDirectory()) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", "evaluations/ must be a real directory, not a symlink", { evalRoot });
  }
  const evalRootReal = fs.realpathSync(evalRoot);
  if (!isWithinDirectory(repoRootReal, evalRootReal)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", "evaluations/ resolves outside repository root", { evalRoot });
  }
  return { evalRoot, evalRootReal };
}

export function resolveContainedEvaluationFile(repoRoot: string, relPath: string): string {
  const cleanRel = assertSafeRelativePath(relPath, "evaluations");
  const { evalRoot, evalRootReal } = resolveEvaluationRoot(repoRoot);
  const segments = cleanRel.split("/").slice(1);
  let cursor = evalRoot;

  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    const lstat = lstatOrNull(cursor);
    if (!lstat) {
      throw new HarnessError("ERR_QUALITY_GATE_FAILED", `Evaluation artifact does not exist: ${cleanRel}`, {
        relPath: cleanRel
      });
    }
    if (lstat.isSymbolicLink()) {
      let targetReal: string;
      try {
        targetReal = fs.realpathSync(cursor);
      } catch {
        throw new HarnessError("ERR_PATH_CONTAINMENT", `Dangling symlink rejected: ${cleanRel}`, { relPath: cleanRel });
      }
      if (!isWithinDirectory(evalRootReal, targetReal)) {
        throw new HarnessError("ERR_PATH_CONTAINMENT", `Symlink escape rejected: ${cleanRel}`, { relPath: cleanRel });
      }
    }
  }

  const finalReal = fs.realpathSync(cursor);
  if (!isWithinDirectory(evalRootReal, finalReal)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Resolved path escapes evaluations/: ${cleanRel}`, { relPath: cleanRel });
  }
  const stat = fs.statSync(finalReal);
  if (!stat.isFile()) {
    throw new HarnessError("ERR_QUALITY_GATE_FAILED", `Evaluation artifact is not a regular file: ${cleanRel}`, {
      relPath: cleanRel
    });
  }
  if (stat.size === 0) {
    throw new HarnessError("ERR_QUALITY_GATE_FAILED", `Evaluation artifact is empty: ${cleanRel}`, { relPath: cleanRel });
  }
  return finalReal;
}

export function resolveContainedWritePath(repoRoot: string, relPath: string): string {
  const cleanRel = assertSafeRelativePath(relPath, "evaluations");
  const { evalRoot, evalRootReal } = resolveEvaluationRoot(repoRoot);
  const segments = cleanRel.split("/").slice(1);
  const dirSegments = segments.slice(0, -1);
  const fileName = segments[segments.length - 1];
  if (!fileName) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Invalid write target: '${relPath}'`);
  }

  let cursor = evalRoot;
  for (const seg of dirSegments) {
    cursor = path.join(cursor, seg);
    const lstat = lstatOrNull(cursor);
    if (lstat) {
      if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
        throw new HarnessError("ERR_PATH_CONTAINMENT", `Write path segment is not a real directory: ${cleanRel}`, {
          relPath: cleanRel
        });
      }
      const segReal = fs.realpathSync(cursor);
      if (!isWithinDirectory(evalRootReal, segReal)) {
        throw new HarnessError("ERR_PATH_CONTAINMENT", `Write directory escapes evaluations/: ${cleanRel}`, {
          relPath: cleanRel
        });
      }
    } else {
      fs.mkdirSync(cursor);
    }
  }

  const parentReal = fs.realpathSync(cursor);
  if (parentReal !== evalRootReal && !isWithinDirectory(evalRootReal, parentReal)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Write parent escapes evaluations/: ${cleanRel}`, { relPath: cleanRel });
  }
  const targetPath = path.join(parentReal, fileName);
  const targetLstat = lstatOrNull(targetPath);
  if (targetLstat?.isSymbolicLink()) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Refusing to write through symlink: ${cleanRel}`, { relPath: cleanRel });
  }
  return targetPath;
}

export function isWithinDirectory(rootReal: string, candidateReal: string): boolean {
  const rel = path.relative(rootReal, candidateReal);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function lstatOrNull(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return null;
    }
    throw err;
  }
}
