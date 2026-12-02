import { execFileSync } from "node:child_process";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath } from "../shared/path-guard.js";

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const VERSION_TOKEN_RE = /^v?\d+\.\d+(?:\.\d+)?$/;
const EXTENSION_RE = /\.[a-zA-Z0-9]+$/;

export function assertSafeScopePattern(raw: string): string {
  if (typeof raw !== "string" || raw.length === 0 || raw !== raw.trim()) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Invalid scope pattern: '${String(raw)}'`);
  }
  if (CONTROL_CHAR_RE.test(raw) || raw.includes(":") || raw.includes("\\") || raw.startsWith("/")) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Unsafe scope pattern: '${raw}'`);
  }
  if (/\*{3,}/.test(raw)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Invalid wildcard run '***' in scope pattern: '${raw}'`);
  }
  const segments = raw.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Traversal or empty segment in scope pattern: '${raw}'`);
  }
  return raw;
}

export function matchesGlobPattern(relPath: string, pattern: string): boolean {
  const safePath = assertSafeRelativePath(relPath);
  const safePat = assertSafeScopePattern(pattern);
  const regexBody = compileGlobToRegex(safePat);
  return new RegExp(`^${regexBody}$`).test(safePath);
}

function compileGlobToRegex(pattern: string): string {
  let out = "";
  let i = 0;
  while (i < pattern.length) {
    if (pattern.startsWith("**/", i) && (i === 0 || pattern[i - 1] === "/")) {
      out += "(?:.+/)?";
      i += 3;
      continue;
    }
    if (pattern.startsWith("**", i)) {
      out += ".*";
      i += 2;
      continue;
    }
    const ch = pattern[i] ?? "";
    if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
    i += 1;
  }
  return out;
}

export function extractPlannedFiles(planMarkdown: string): string[] {
  const found: string[] = [];
  let inPlanned = false;
  for (const line of planMarkdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^##\s+/.test(trimmed)) {
      inPlanned = /^##\s+Planned Files\b/i.test(trimmed);
      continue;
    }
    if (!inPlanned) continue;
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      const normalized = normalizePlannedToken((m[1] ?? "").trim());
      if (normalized) {
        found.push(normalized);
      }
    }
  }
  return [...new Set(found)];
}

function normalizePlannedToken(raw: string): string | null {
  if (!raw || /\s/.test(raw) || CONTROL_CHAR_RE.test(raw)) return null;
  if (raw.startsWith("-") || raw.startsWith("/") || raw.includes("\\")) return null;
  if (raw.includes(":") || /[();,=]/.test(raw) || VERSION_TOKEN_RE.test(raw)) return null;

  let candidate = raw.startsWith("./") ? raw.slice(2) : raw;
  if (candidate.endsWith("/")) {
    candidate = `${candidate.slice(0, -1)}/**`;
  }
  if (!candidate || candidate === "." || candidate === "..") return null;
  if (!candidate.includes("/") && !candidate.includes("*") && !EXTENSION_RE.test(candidate)) {
    return null;
  }
  try {
    return assertSafeScopePattern(candidate);
  } catch {
    return null;
  }
}

export function detectChangedFiles(repoRoot: string): string[] {
  let out: string;
  try {
    out = execFileSync("git", ["-c", "core.quotepath=false", "status", "--porcelain", "-z", "-uall"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch (err) {
    throw new HarnessError(
      "ERR_SCOPE_VIOLATION",
      "Unable to detect changed files via git status (ensure repository is a git work tree or pass explicit changedFiles / --files)",
      { cause: err instanceof Error ? err.message : String(err) }
    );
  }

  const tokens = out.split("\0");
  const files: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i] ?? "";
    if (entry.length < 4) continue;
    const x = entry[0] ?? " ";
    const y = entry[1] ?? " ";
    const primaryPath = entry.slice(3).replace(/\\/g, "/");
    if (primaryPath) files.push(primaryPath);
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      const oldPath = (tokens[i + 1] ?? "").replace(/\\/g, "/");
      if (oldPath) files.push(oldPath);
      i += 1;
    }
  }
  return [...new Set(files)].sort();
}
