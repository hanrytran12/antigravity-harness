import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { CheckerExecutionRequest, CheckerExecutor } from "../src/adapters/platform-adapter.js";
import type { EvaluationCommandResult } from "../src/domain/evaluation-schema.js";
import type { ActiveRunState, RetryBudgetOptions } from "../src/domain/types.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import type { RuntimeController } from "../src/runtime/state-machine.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

export { cleanupFixture };

export interface E2eWorkspaceOptions {
  readonly prefix?: string;
  readonly withGit?: boolean;
  readonly withFullHarness?: boolean;
  readonly packageScripts?: Record<string, string>;
}

export interface BashRunResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function resolveBashBinary(): string {
  if (process.env.HARNESS_BASH && fs.existsSync(process.env.HARNESS_BASH)) return process.env.HARNESS_BASH;
  if (process.platform === "win32") {
    for (const candidate of ["C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files\\Git\\usr\\bin\\bash.exe"]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return "bash";
}

export function runBashInWorkspace(dir: string, args: readonly string[]): BashRunResult {
  const res = spawnSync(resolveBashBinary(), [...args], { cwd: dir, encoding: "utf8" });
  if (res.error) throw res.error;
  return { status: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

export function runGitInWorkspace(dir: string, args: readonly string[]): string {
  const res = spawnSync("git", [...args], { cwd: dir, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return (res.stdout ?? "").trim();
}

function writeFullHarnessFiles(dir: string, packageScripts?: Record<string, string>): void {
  const files: Record<string, string> = {
    ".gitignore": "node_modules/\ndist/\n.harness/lock.json\n",
    "AGENTS.md": "# AGENTS\n## Startup Rules\n## Maker-Checker\none feature at a time, pending-review, evaluator, invoke_subagent\n## Definition of Done\n",
    "ANTIGRAVITY.md": "# ANTIGRAVITY\n",
    "docs/ARCHITECTURE.md": "# Architecture\n",
    "docs/PRODUCT.md": "# Product\n",
    "docs/RELIABILITY.md": "# Reliability\n",
    "progress.md": "# Progress\n",
    "session-handoff.md": "# Handoff\n## Loop State\n",
    "loop-state.md": "# Loop State\n",
    "clean-state-checklist.md": "# Checklist\n",
    "evaluator-rubric.md": "# Rubric\n",
    "quality-document.md": "# Quality\n",
    "maker-prompt.md": "# Maker\n",
    "checker-prompt.md": "# Checker\n",
    "skills/demo/SKILL.md": "---\nname: demo\ndescription: Demo skill\n---\n# Demo\n"
  };
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, "utf8");
  }
  const pkg = {
    name: "e2e-fixture",
    version: "1.0.0",
    scripts: packageScripts ?? { check: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(0)\"" }
  };
  fs.writeFileSync(path.join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(dir, "package-lock.json"), "{\"name\":\"e2e-fixture\",\"lockfileVersion\":3}\n", "utf8");
  fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
  for (const script of ["init.sh", "tools/audit-harness.sh"]) {
    const dest = path.join(dir, script);
    fs.copyFileSync(path.join(REPO_ROOT, script), dest);
    if (process.platform !== "win32") fs.chmodSync(dest, 0o755);
  }
}

export function createE2eWorkspace(options: E2eWorkspaceOptions = {}): string {
  const dir = createFixtureRepo(options.prefix ?? "harness-e2e-");
  try {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const version = \"1.0.0\";\n", "utf8");
    if (options.withFullHarness) writeFullHarnessFiles(dir, options.packageScripts);
    if (options.withGit !== false) {
      runGitInWorkspace(dir, ["init"]);
      runGitInWorkspace(dir, ["config", "user.email", "e2e@example.test"]);
      runGitInWorkspace(dir, ["config", "user.name", "Harness E2E"]);
      runGitInWorkspace(dir, ["add", "-A"]);
      runGitInWorkspace(dir, ["commit", "-m", "chore: initial e2e fixture"]);
    }
    return dir;
  } catch (err) {
    cleanupFixture(dir);
    throw err;
  }
}

export function createDirLink(target: string, linkPath: string): void {
  fs.symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
}

export function advanceToSubmitted(
  ctrl: RuntimeController,
  featureId: string,
  budgets?: RetryBudgetOptions
): ActiveRunState {
  ctrl.startFeature(featureId, budgets);
  ctrl.transitionPhase("implementing", { actor: "maker", reason: "plan verified" });
  ctrl.transitionPhase("self_verifying", { actor: "maker", reason: "self-verification started" });
  return ctrl.submitForReview();
}

export function writeVerdictArtifacts(
  dir: string,
  input: {
    readonly featureId: string;
    readonly runId: string;
    readonly iteration: number;
    readonly snapshotHash: string;
    readonly verdict: "PASS" | "FAIL";
    readonly evaluatedBy?: "evaluator" | "maker";
    readonly blockingIssues?: readonly string[];
    readonly commands?: readonly EvaluationCommandResult[];
    readonly gitHead?: string;
  }
): { readonly reportPath: string; readonly recordPath: string } {
  const reportPath = `evaluations/evaluation-report-${input.featureId}-iter-${input.iteration}.md`;
  const recordPath = `evaluations/evaluation-record-${input.featureId}-iter-${input.iteration}.json`;
  const blocking = input.blockingIssues ?? (input.verdict === "FAIL" ? ["blocking defect found"] : []);
  writeEvaluationReportExclusive(dir, reportPath, `# Evaluation Report — ${input.featureId} (Iter ${input.iteration})\nVerdict: ${input.verdict}\n`);
  const record = makeValidEvaluationRecord({
    featureId: input.featureId,
    runId: input.runId,
    iteration: input.iteration,
    snapshotHash: input.snapshotHash,
    reportPath,
    verdict: input.verdict,
    evaluatedBy: input.evaluatedBy ?? "evaluator",
    gitHead: input.gitHead,
    commands: input.commands ? [...input.commands] : [
      { command: "npm run check", exitCode: 0, status: "PASS", mandatory: true, summary: "0 errors" },
      { command: "npm test", exitCode: 0, status: "PASS", mandatory: true, summary: "all passed" }
    ],
    issues: { blocking: [...blocking], nonBlocking: [] }
  });
  writeEvaluationRecordExclusive(dir, recordPath, record);
  return { reportPath, recordPath };
}

export function createMockCheckerExecutor(
  dir: string,
  decide: (req: CheckerExecutionRequest) => "PASS" | "FAIL"
): CheckerExecutor {
  return async (req) => {
    const verdict = decide(req);
    const { recordPath, reportPath } = writeVerdictArtifacts(dir, {
      featureId: req.packet.featureId,
      runId: req.packet.runId,
      iteration: req.packet.iteration,
      snapshotHash: req.packet.snapshotHash,
      verdict
    });
    return { ok: true, invocationId: `mock-checker-${req.packet.iterationId}`, recordPath, reportPath };
  };
}
