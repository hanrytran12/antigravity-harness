import * as fs from "node:fs";
import * as path from "node:path";
import {
  countMatchingFiles,
  countSkills,
  defaultCommandRunner,
  hasNonEmptyRecord,
  isDirectory,
  isExecutableScript,
  isRegularFile,
  parseJsonObject,
  type BootstrapCommandRunner
} from "./bootstrap-helpers.js";

export type { BootstrapCommandRunner };
export type BootstrapMode = "verify" | "setup";
export type CheckStatus = "PASS" | "FAIL" | "SKIP" | "N/A";

export interface BootstrapCheck {
  readonly id: string;
  readonly status: CheckStatus;
  readonly mandatory: boolean;
  readonly message: string;
}

export interface BootstrapReport {
  readonly ok: boolean;
  readonly mode: BootstrapMode;
  readonly repoRoot: string;
  readonly counts: { readonly pass: number; readonly fail: number; readonly skip: number; readonly na: number };
  readonly checks: BootstrapCheck[];
}

export interface BootstrapOptions {
  readonly mode?: BootstrapMode;
  readonly runCommands?: boolean;
  readonly runner?: BootstrapCommandRunner;
}

const REQUIRED_FILES = [
  "AGENTS.md", "ANTIGRAVITY.md", "feature_list.json", "progress.md",
  "session-handoff.md", "clean-state-checklist.md", "evaluator-rubric.md",
  "quality-document.md", "maker-prompt.md", "checker-prompt.md", "loop-state.md",
  "docs/ARCHITECTURE.md", "docs/PRODUCT.md", "docs/RELIABILITY.md", ".gitignore"
];

export function runBootstrapVerification(repoRoot: string, options: BootstrapOptions = {}): BootstrapReport {
  const root = path.resolve(repoRoot);
  const mode: BootstrapMode = options.mode ?? "verify";
  const runCommands = options.runCommands ?? true;
  const runner = options.runner ?? defaultCommandRunner;
  const checks: BootstrapCheck[] = [];
  const push = (id: string, status: CheckStatus, mandatory: boolean, message: string): void => {
    checks.push({ id, status, mandatory, message });
  };

  if (!isDirectory(root)) {
    push("dir:root", "FAIL", true, `Target directory does not exist: ${root}`);
    return finalizeReport(root, mode, checks);
  }

  for (const rel of REQUIRED_FILES) {
    const ok = isRegularFile(path.join(root, rel));
    push(`file:${rel}`, ok ? "PASS" : "FAIL", true, ok ? `Found ${rel}` : `Missing ${rel}`);
  }
  if (isRegularFile(path.join(root, "feature_list.json"))) {
    const valid = parseJsonObject(path.join(root, "feature_list.json")) !== null;
    push("json:feature_list.json", valid ? "PASS" : "FAIL", true, valid ? "feature_list.json is a valid JSON object" : "feature_list.json is not a valid JSON object");
  }
  const hasEvals = isDirectory(path.join(root, "evaluations"));
  push("dir:evaluations", hasEvals ? "PASS" : "FAIL", true, hasEvals ? "Found evaluations/" : "Missing evaluations/");

  const docsCount = countMatchingFiles(path.join(root, "docs"), (n) => n.endsWith(".md"));
  push("dir:docs", docsCount >= 3 ? "PASS" : "FAIL", true, `docs/ has ${docsCount} markdown file(s) (min 3)`);

  const skillsCount = countSkills(path.join(root, "skills"));
  push("dir:skills", skillsCount >= 1 ? "PASS" : "FAIL", true, `skills/ has ${skillsCount} skill(s) (min 1)`);

  for (const script of ["init.sh", "tools/audit-harness.sh"]) {
    const full = path.join(root, script);
    if (!isRegularFile(full)) {
      push(`script:${script}`, "FAIL", true, `Missing script ${script}`);
    } else {
      const execOk = isExecutableScript(full);
      push(`script:${script}:exec`, execOk ? "PASS" : "FAIL", true, execOk ? `${script} is executable` : `${script} is not executable`);
      const hasCr = fs.readFileSync(full).includes(0x0d);
      push(`script:${script}:lf`, hasCr ? "FAIL" : "PASS", true, hasCr ? `${script} contains CRLF` : `${script} uses LF`);
    }
  }

  verifyNodeProject(root, mode, runCommands, runner, push);
  return finalizeReport(root, mode, checks);
}

function finalizeReport(root: string, mode: BootstrapMode, checks: BootstrapCheck[]): BootstrapReport {
  const counts = { pass: 0, fail: 0, skip: 0, na: 0 };
  for (const c of checks) {
    if (c.status === "PASS") counts.pass += 1;
    else if (c.status === "FAIL") counts.fail += 1;
    else if (c.status === "SKIP") counts.skip += 1;
    else counts.na += 1;
  }
  const mandatorySkipped = checks.some((c) => c.mandatory && c.status === "SKIP");
  return { ok: counts.fail === 0 && !mandatorySkipped, mode, repoRoot: root, counts, checks };
}

function verifyNodeProject(
  root: string,
  mode: BootstrapMode,
  runCommands: boolean,
  runner: BootstrapCommandRunner,
  push: (id: string, status: CheckStatus, mandatory: boolean, message: string) => void
): void {
  const pkgPath = path.join(root, "package.json");
  if (!isRegularFile(pkgPath)) {
    push("node:project", "N/A", false, "No package.json found; Node.js verification not applicable");
    return;
  }
  const pkg = parseJsonObject(pkgPath);
  if (!pkg) {
    push("json:package.json", "FAIL", true, "package.json is not a valid JSON object");
    return;
  }
  push("json:package.json", "PASS", true, "package.json is a valid JSON object");

  const hasDeps = hasNonEmptyRecord(pkg.dependencies) || hasNonEmptyRecord(pkg.devDependencies);
  let depsReady = true;
  if (!hasDeps) {
    push("node:deps", "N/A", false, "No dependencies declared in package.json");
  } else if (mode === "setup") {
    const hasLock = isRegularFile(path.join(root, "package-lock.json")) || isRegularFile(path.join(root, "npm-shrinkwrap.json"));
    if (!hasLock) {
      push("node:setup", "FAIL", true, "Setup mode requires package-lock.json or npm-shrinkwrap.json for npm ci");
      depsReady = false;
    } else if (!runCommands) {
      push("node:setup", "SKIP", true, "npm ci skipped because runCommands is false");
      depsReady = false;
    } else {
      const res = runner("npm", ["ci"], root);
      push("node:setup", res.exitCode === 0 ? "PASS" : "FAIL", true, res.exitCode === 0 ? "npm ci succeeded" : `npm ci failed: ${res.output}`);
      depsReady = res.exitCode === 0;
    }
  } else {
    const hasNodeModules = isDirectory(path.join(root, "node_modules"));
    push("node:deps", hasNodeModules ? "PASS" : "FAIL", true, hasNodeModules ? "node_modules present (read-only)" : "node_modules missing; run setup mode");
    depsReady = hasNodeModules;
  }

  const scripts = pkg.scripts && typeof pkg.scripts === "object" && !Array.isArray(pkg.scripts)
    ? (pkg.scripts as Record<string, unknown>)
    : {};
  checkNpmScript(root, scripts, "check", true, depsReady && runCommands, runner, push);
  checkNpmScript(root, scripts, "test", true, depsReady && runCommands, runner, push);
  checkNpmScript(root, scripts, "lint", false, depsReady && runCommands, runner, push);
}

function checkNpmScript(
  root: string,
  scripts: Record<string, unknown>,
  name: string,
  mandatory: boolean,
  shouldRun: boolean,
  runner: BootstrapCommandRunner,
  push: (id: string, status: CheckStatus, mandatory: boolean, message: string) => void
): void {
  const raw = typeof scripts[name] === "string" ? scripts[name].trim() : "";
  const isPlaceholder = name === "test" && raw.includes("Error: no test specified");
  if (!raw || isPlaceholder) {
    push(`npm:${name}`, mandatory ? "FAIL" : "SKIP", mandatory, mandatory ? `Mandatory npm script '${name}' missing or placeholder` : `Optional npm script '${name}' not defined`);
    return;
  }
  if (!shouldRun) {
    push(`npm:${name}`, "SKIP", mandatory, `npm script '${name}' defined; execution skipped (deps unavailable or deferred)`);
    return;
  }
  const res = runner("npm", ["run", name], root);
  push(`npm:${name}`, res.exitCode === 0 ? "PASS" : "FAIL", mandatory, res.exitCode === 0 ? `npm run ${name} succeeded` : `npm run ${name} failed`);
}
