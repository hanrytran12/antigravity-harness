import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli/index.js";
import { scaffoldHarnessProject } from "../src/runtime/project-scaffolder.js";
import { loadFeatureCatalog, loadRuntimeState } from "../src/runtime/state-store.js";
import { cleanupFixture, createDirLink, runBashInWorkspace, runGitInWorkspace, writeVerdictArtifacts } from "./e2e-helper.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function runBin(cwd: string, bin: "npm" | "npx", args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const res = process.platform === "win32"
    ? spawnSync("cmd.exe", ["/d", "/c", bin, ...args], { cwd, encoding: "utf8" })
    : spawnSync(bin, args, { cwd, encoding: "utf8" });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function initGitCommit(dir: string, message: string): void {
  runGitInWorkspace(dir, ["init"]);
  runGitInWorkspace(dir, ["config", "user.email", "demo@example.test"]);
  runGitInWorkspace(dir, ["config", "user.name", "Demo"]);
  runGitInWorkspace(dir, ["add", "-A"]);
  runGitInWorkspace(dir, ["commit", "-m", message]);
}

describe("ProjectScaffolderAndPackaging", () => {
  it("scaffolds a clean V2 project via CLI, adapts docs to npx harness, passes audits/CI, and runs full V2 lifecycle", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "harness-cli-scaffold-"));
    const dir = path.join(base, "demo-app");
    try {
      const res = runCli(["scaffold", dir, "--name", "demo-app", "--json"]);
      assert.equal(res.exitCode, 0, JSON.stringify(res.payload));
      const data = (res.payload as { data: { projectName: string; created: string[]; skipped: string[] } }).data;
      assert.equal(data.projectName, "demo-app");
      assert.equal(data.skipped.length, 0);
      assert.ok(data.created.includes("AGENTS.md") && data.created.includes("init.sh") && data.created.includes(".gitignore"));
      assert.equal(fs.existsSync(path.join(dir, "src")), false);
      assert.equal(fs.existsSync(path.join(dir, "tests")), false);

      for (const rel of ["AGENTS.md", "ANTIGRAVITY.md", "maker-prompt.md", "checker-prompt.md", "clean-state-checklist.md"]) {
        const text = fs.readFileSync(path.join(dir, rel), "utf8");
        assert.ok(!text.includes("\r") && text.trimEnd().split("\n").length < 200, `${rel} LF/<200 check`);
        assert.doesNotMatch(text, /node dist\/src\/cli\/index\.js|tools\/test-init\.sh|harness-v2-final-audit/);
      }
      assert.match(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), /npx harness recover --json/);
      assert.match(fs.readFileSync(path.join(dir, "checker-prompt.md"), "utf8"), /node_modules\/antigravity-harness\/dist\/src\/domain\/evaluation-schema\.d\.ts/);
      assert.match(fs.readFileSync(path.join(dir, "clean-state-checklist.md"), "utf8"), /- \[ \] `npx harness verify --json`/);
      if (process.platform !== "win32") {
        for (const sh of ["init.sh", "tools/audit-harness.sh", "tools/ci-verify.sh"]) {
          assert.notEqual(fs.statSync(path.join(dir, sh)).mode & 0o111, 0, `${sh} executable`);
        }
      }

      const pkg = { name: "demo-app", version: "1.0.0", scripts: { check: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(0)\"" } };
      fs.writeFileSync(path.join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
      fs.writeFileSync(path.join(dir, "plans", "initial-setup.md"), "# Plan\n\n## Acceptance Criteria\n- Ready\n\n## Planned Files\n- `plans/initial-setup.md`\n- `src/index.ts`\n", "utf8");
      initGitCommit(dir, "chore: scaffold");
      for (const [cwd, args] of [[dir, ["init.sh"]], [dir, ["tools/audit-harness.sh", "."]], [REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]], [REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]]] as const) {
        const b = runBashInWorkspace(cwd, args);
        assert.equal(b.status, 0, b.stdout + b.stderr);
      }
      assert.equal(runCli(["start", "initial-setup", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["transition", "implementing", "--reason", "plan ready", "--root", dir, "--json"]).exitCode, 0);
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const ok = true;\n", "utf8");
      assert.equal(runCli(["scope-check", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["transition", "self_verifying", "--reason", "verified", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["submit", "--root", dir, "--json"]).exitCode, 0);
      const run = loadRuntimeState(dir).activeRun!;
      const { recordPath } = writeVerdictArtifacts(dir, { featureId: "initial-setup", runId: run.runId, iteration: 1, snapshotHash: run.snapshotHash ?? "", verdict: "PASS" });
      assert.equal(runCli(["gate", recordPath, "--root", dir, "--json"]).exitCode, 0);
      assert.equal(loadFeatureCatalog(dir).features[0]?.status, "pass");
      assert.equal(runCli(["verify", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["events", "--archive", "--root", dir, "--json"]).exitCode, 0);
    } finally { cleanupFixture(base); }
  });

  it("adopts into an existing project non-destructively, merges .gitignore safely, reports warnings, and supports --force", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-adopt-"));
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const v = 42;\n", "utf8");
      fs.writeFileSync(path.join(dir, "docs", "PRODUCT.md"), "# Custom Product Doc\n", "utf8");
      fs.writeFileSync(path.join(dir, ".gitignore"), "custom-secret/\n.next/\n", "utf8");
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({
        name: "@acme/existing-app", version: "1.0.0", scripts: { test: "echo \"Error: no test specified\" && exit 1" }
      }, null, 2) + "\n", "utf8");

      const r1 = scaffoldHarnessProject(dir);
      assert.equal(r1.projectName, "@acme/existing-app");
      assert.ok(r1.skipped.includes("docs/PRODUCT.md") && r1.updated.includes(".gitignore"));
      assert.equal(fs.readFileSync(path.join(dir, "src", "app.ts"), "utf8"), "export const v = 42;\n");
      assert.equal(fs.readFileSync(path.join(dir, "docs", "PRODUCT.md"), "utf8"), "# Custom Product Doc\n");
      const gi = fs.readFileSync(path.join(dir, ".gitignore"), "utf8");
      assert.ok(gi.includes("custom-secret/") && gi.includes(".next/") && gi.includes(".harness/lock.json"));
      assert.ok(r1.warnings.some((w) => w.includes(".git")) && r1.warnings.some((w) => w.includes("'check'")) && r1.warnings.some((w) => w.includes("'test'")));

      const r2 = scaffoldHarnessProject(dir);
      assert.equal(r2.created.length, 0);
      assert.equal(r2.updated.length, 0);
      assert.ok(r2.skipped.includes(".gitignore"));

      const rForce = runCli(["scaffold", dir, "--force", "--json"]);
      assert.equal(rForce.exitCode, 0);
      assert.ok((rForce.payload as { data: { updated: string[] } }).data.updated.includes("docs/PRODUCT.md"));
      assert.match(fs.readFileSync(path.join(dir, "docs", "PRODUCT.md"), "utf8"), /@acme\/existing-app/);
      assert.equal(fs.readFileSync(path.join(dir, "src", "app.ts"), "utf8"), "export const v = 42;\n");
      assert.ok(fs.readFileSync(path.join(dir, ".gitignore"), "utf8").includes("custom-secret/"));
    } finally {
      cleanupFixture(dir);
    }
  });

  it("packages via npm pack and runs npx harness scaffold, verify, and full consumer ci-verify.sh in an isolated consumer repo", () => {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    assert.equal(pkgJson.scripts?.prepare, "npm run build");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "harness-pack-e2e-"));
    const packDir = path.join(tmp, "pack"), consumerDir = path.join(tmp, "consumer");
    fs.mkdirSync(packDir, { recursive: true });
    fs.mkdirSync(consumerDir, { recursive: true });
    try {
      const packRes = runBin(REPO_ROOT, "npm", ["pack", "--ignore-scripts", "--pack-destination", packDir, "--json"]);
      assert.equal(packRes.status, 0, packRes.stdout + packRes.stderr);
      const entry = (JSON.parse(packRes.stdout) as Array<{ filename: string; files: Array<{ path: string }> }>)[0]!;
      const filePaths = new Set(entry.files.map((f) => f.path));
      for (const req of ["dist/src/cli/index.js", "init.sh", "tools/audit-harness.sh", "tools/ci-verify.sh", "AGENTS.md", ".gitattributes"]) {
        assert.ok(filePaths.has(req), `tarball missing required asset: ${req}`);
      }
      for (const p of filePaths) {
        assert.ok(!p.startsWith("tests/") && !p.startsWith("evaluations/") && !p.startsWith(".harness/") && !p.startsWith("plans/"), `tarball leaked: ${p}`);
      }

      fs.writeFileSync(path.join(consumerDir, "package.json"), JSON.stringify({
        name: "consumer-app", version: "1.0.0", scripts: { check: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(0)\"" }
      }, null, 2) + "\n", "utf8");
      const inst = runBin(consumerDir, "npm", ["install", "--offline", "--no-audit", "--no-fund", "-D", path.join(packDir, entry.filename)]);
      assert.equal(inst.status, 0, inst.stdout + inst.stderr);
      assert.equal(runBin(consumerDir, "npx", ["--no-install", "harness", "scaffold", ".", "--name", "consumer-app", "--json"]).status, 0);
      assert.equal(runBin(consumerDir, "npx", ["--no-install", "harness", "verify", "--json"]).status, 0);
      initGitCommit(consumerDir, "chore: adopt harness");

      const ciFull = runBashInWorkspace(consumerDir, ["tools/ci-verify.sh", "."]);
      assert.equal(ciFull.status, 0, ciFull.stdout + ciFull.stderr);
      assert.match(ciFull.stdout, /\[OK\] harness bootstrap --verify-only/);
      assert.match(ciFull.stdout, /\[OK\] harness verify passed/);
    } finally {
      cleanupFixture(tmp);
    }
  });

  it("rejects symlink escapes pre-flight without partial writes, path-type conflicts, invalid names, missing assets, and bad CLI flags", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "harness-scaffold-sec-"));
    try {
      const outside = path.join(tmp, "outside"), symTarget = path.join(tmp, "sym-target");
      fs.mkdirSync(outside, { recursive: true });
      fs.mkdirSync(symTarget, { recursive: true });
      createDirLink(outside, path.join(symTarget, "docs"));
      assert.throws(() => scaffoldHarnessProject(symTarget), (e: { code?: string }) => e.code === "ERR_PATH_CONTAINMENT");
      assert.equal(fs.existsSync(path.join(symTarget, "AGENTS.md")), false);
      assert.equal(fs.readdirSync(outside).length, 0);

      const linkRoot = path.join(tmp, "link-root");
      createDirLink(outside, linkRoot);
      assert.throws(() => scaffoldHarnessProject(linkRoot), (e: { code?: string }) => e.code === "ERR_PATH_CONTAINMENT");

      const conflictDir = path.join(tmp, "conflict");
      fs.mkdirSync(conflictDir, { recursive: true });
      fs.writeFileSync(path.join(conflictDir, "tools"), "not-a-dir", "utf8");
      assert.throws(() => scaffoldHarnessProject(conflictDir), (e: { code?: string }) => e.code === "ERR_PATH_CONTAINMENT");
      assert.equal(fs.existsSync(path.join(conflictDir, "AGENTS.md")), false);

      assert.throws(() => scaffoldHarnessProject(path.join(tmp, "bad-pkg"), { packageRoot: outside }), (e: { code?: string }) => e.code === "ERR_STATE_INCONSISTENT");
      assert.equal(fs.existsSync(path.join(tmp, "bad-pkg")), false);

      for (const badArgs of [
        ["scaffold", tmp, "--name", "../evil", "--json"], ["scaffold", tmp, "--name", "   ", "--json"],
        ["scaffold", "", "--json"], ["scaffold", tmp, "extra-arg", "--json"], ["scaffold", tmp, "--archive", "--json"]
      ]) {
        const res = runCli(badArgs);
        assert.equal(res.exitCode, 1);
        assert.equal((res.payload as { code?: string }).code, "ERR_CLI_USAGE");
      }
    } finally {
      cleanupFixture(tmp);
    }
  });
});
