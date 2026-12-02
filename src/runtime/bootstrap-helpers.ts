import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export type BootstrapCommandRunner = (
  cmd: string,
  args: readonly string[],
  cwd: string
) => { readonly exitCode: number; readonly output: string };

export function defaultCommandRunner(
  cmd: string,
  args: readonly string[],
  cwd: string
): { readonly exitCode: number; readonly output: string } {
  const res = spawnSync(cmd, [...args], { cwd, encoding: "utf8", shell: process.platform === "win32" });
  return { exitCode: res.status ?? 1, output: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
}

export function parseJsonObject(filePath: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function hasNonEmptyRecord(value: unknown): boolean {
  return Boolean(
    value && typeof value === "object" && !Array.isArray(value) && Object.keys(value as Record<string, unknown>).length > 0
  );
}

export function isRegularFile(p: string): boolean {
  try {
    return fs.lstatSync(p).isFile();
  } catch {
    return false;
  }
}

export function isDirectory(p: string): boolean {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function isExecutableScript(filePath: string): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile()) {
      return false;
    }
    if (process.platform === "win32") {
      // Matches Git Bash `-x` behavior on Windows: shell scripts require a `#!` shebang.
      const fd = fs.openSync(filePath, "r");
      try {
        const buf = Buffer.alloc(2);
        const bytes = fs.readSync(fd, buf, 0, 2, 0);
        return bytes === 2 && buf.toString("utf8") === "#!";
      } finally {
        fs.closeSync(fd);
      }
    }
    return (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

export function countMatchingFiles(dir: string, predicate: (name: string) => boolean): number {
  if (!isDirectory(dir)) return 0;
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && predicate(e.name)).length;
}

export function countSkills(dir: string): number {
  if (!isDirectory(dir)) return 0;
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && isRegularFile(path.join(dir, e.name, "SKILL.md"))).length;
}
