import * as fs from "node:fs";
import * as path from "node:path";
import { writeTextAtomicSync } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath, isWithinDirectory } from "../shared/path-guard.js";

export const HARNESS_GITIGNORE_ENTRIES: readonly string[] = [
  "evaluation-report.md",
  ".harness/lock.json",
  ".harness/.tmp-*",
  ".harness/tmp/"
];

export const DEFAULT_GITIGNORE_ENTRIES: readonly string[] = [
  "node_modules/", "dist/", ".env", ".env.local", "*.log", ".DS_Store",
  "coverage/", ".vscode/", "build/", "*.tsbuildinfo", ...HARNESS_GITIGNORE_ENTRIES
];

const SIMPLE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/;
const SCOPED_NAME_RE = /^@[A-Za-z0-9][A-Za-z0-9._-]{0,49}\/[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/;

export function normalizeLf(raw: string): string {
  const lf = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return lf.endsWith("\n") ? lf : `${lf}\n`;
}

export function isValidProjectName(name: string): boolean {
  return Boolean(name) && !name.includes("..") && (SIMPLE_NAME_RE.test(name) || SCOPED_NAME_RE.test(name));
}

export function resolveProjectName(resolvedTarget: string, explicit?: string): string {
  if (explicit !== undefined) {
    const trimmed = explicit.trim();
    if (!isValidProjectName(trimmed)) {
      throw new HarnessError("ERR_CLI_USAGE", `Invalid --name value '${explicit}'`);
    }
    return trimmed;
  }
  const pkgPath = path.join(resolvedTarget, "package.json");
  if (lstatOrNull(pkgPath)?.isFile()) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: unknown };
      if (typeof parsed.name === "string" && isValidProjectName(parsed.name.trim())) return parsed.name.trim();
    } catch { /* reported in collectConsumerWarnings */ }
  }
  const base = path.basename(resolvedTarget).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return base && isValidProjectName(base) ? base : "my-project";
}

export function validateTargetRootBeforeCreate(resolvedTarget: string): void {
  const targetLstat = lstatOrNull(resolvedTarget);
  if (targetLstat) {
    if (targetLstat.isSymbolicLink() || !targetLstat.isDirectory()) {
      throw new HarnessError("ERR_PATH_CONTAINMENT", `Scaffold target must be a real directory: ${resolvedTarget}`);
    }
    return;
  }
  let cursor = path.dirname(resolvedTarget);
  while (true) {
    const stat = lstatOrNull(cursor);
    if (stat) {
      try {
        if (!fs.statSync(cursor).isDirectory()) {
          throw new HarnessError("ERR_PATH_CONTAINMENT", `Scaffold ancestor is not a directory: ${cursor}`);
        }
      } catch (err) {
        if (err instanceof HarnessError) throw err;
        throw new HarnessError("ERR_PATH_CONTAINMENT", `Scaffold ancestor is inaccessible or broken symlink: ${cursor}`);
      }
      return;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}

export function validateContainedScaffoldTarget(rootReal: string, relPath: string): void {
  const safe = assertSafeRelativePath(relPath);
  const segments = safe.split("/");
  let cursor = rootReal;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]!);
    const stat = lstatOrNull(cursor);
    if (!stat) return;
    if (stat.isSymbolicLink()) {
      throw new HarnessError("ERR_PATH_CONTAINMENT", `Refusing to scaffold through symlink: ${safe}`, { relPath: safe });
    }
    if (!isWithinDirectory(rootReal, fs.realpathSync(cursor))) {
      throw new HarnessError("ERR_PATH_CONTAINMENT", `Scaffold target escapes target directory: ${safe}`, { relPath: safe });
    }
    const isLeaf = i === segments.length - 1;
    if ((!isLeaf && !stat.isDirectory()) || (isLeaf && !stat.isFile())) {
      throw new HarnessError("ERR_PATH_CONTAINMENT", `Path type conflict at scaffold target: ${safe}`, { relPath: safe });
    }
  }
}

export function mergeGitignore(targetReal: string): "created" | "updated" | "skipped" {
  const fullPath = path.join(targetReal, ".gitignore");
  if (!fs.existsSync(fullPath)) {
    writeTextAtomicSync(fullPath, `${DEFAULT_GITIGNORE_ENTRIES.join("\n")}\n`);
    return "created";
  }
  const existing = normalizeLf(fs.readFileSync(fullPath, "utf8"));
  const lines = new Set(existing.split("\n").map((line) => line.trim()));
  const missing = HARNESS_GITIGNORE_ENTRIES.filter((entry) => !lines.has(entry));
  if (missing.length === 0) return "skipped";
  const prefix = existing.trimEnd();
  const block = `# Antigravity Harness V2 runtime artifacts\n${missing.join("\n")}\n`;
  writeTextAtomicSync(fullPath, prefix ? `${prefix}\n\n${block}` : block);
  return "updated";
}

export function collectConsumerWarnings(targetReal: string): string[] {
  const warnings: string[] = [];
  if (!fs.existsSync(path.join(targetReal, ".git"))) {
    warnings.push("No .git directory detected; run 'git init' before using 'npx harness scope-check'");
  }
  const pkgPath = path.join(targetReal, "package.json");
  if (!lstatOrNull(pkgPath)?.isFile()) return warnings;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      warnings.push("package.json exists but is not a valid JSON object");
      return warnings;
    }
    const rawScripts = (parsed as Record<string, unknown>).scripts;
    const scripts = rawScripts && typeof rawScripts === "object" && !Array.isArray(rawScripts)
      ? (rawScripts as Record<string, unknown>) : {};
    if (typeof scripts.check !== "string" || !scripts.check.trim()) {
      warnings.push("package.json is missing a 'check' script (required by init.sh and CI)");
    }
    if (typeof scripts.test !== "string" || !scripts.test.trim() || scripts.test.includes("Error: no test specified")) {
      warnings.push("package.json 'test' script is missing or placeholder (required by init.sh and CI)");
    }
  } catch {
    warnings.push("package.json exists but is not valid JSON");
  }
  return warnings;
}

export function lstatOrNull(target: string): fs.Stats | null {
  try { return fs.lstatSync(target); } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}
