import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { scaffoldHarnessProject } from "../src/runtime/project-scaffolder.js";
import { loadFeatureCatalog, saveFeatureCatalog } from "../src/runtime/state-store.js";
import { cleanupFixture, runBashInWorkspace, runGitInWorkspace } from "./e2e-helper.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function runBin(cwd: string, bin: "npm" | "npx", args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const res = process.platform === "win32"
    ? spawnSync("cmd.exe", ["/d", "/c", bin, ...args], { cwd, encoding: "utf8" })
    : spawnSync(bin, args, { cwd, encoding: "utf8" });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function initGitCommit(dir: string): void {
  runGitInWorkspace(dir, ["init"]);
  runGitInWorkspace(dir, ["config", "user.email", "ci@example.test"]);
  runGitInWorkspace(dir, ["config", "user.name", "CI Test"]);
  runGitInWorkspace(dir, ["add", "-A"]);
  runGitInWorkspace(dir, ["commit", "-m", "chore: init"]);
}

function writeAppCli(dir: string, source: string): void {
  const cliPath = path.join(dir, "dist", "src", "cli", "index.js");
  fs.mkdirSync(path.dirname(cliPath), { recursive: true });
  fs.writeFileSync(cliPath, source, "utf8");
}

describe("ProjectScaffolderConsumerCICollisionAndFailClosed", () => {
  it("resolves installed/hoisted antigravity-harness over consumer dist/src/cli/index.js and blocks forged PASS", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "harness-ci-collision-"));
    const packDir = path.join(tmp, "pack");
    const consumerDir = path.join(tmp, "consumer");
    fs.mkdirSync(packDir, { recursive: true });
    fs.mkdirSync(consumerDir, { recursive: true });
    try {
      const packRes = runBin(REPO_ROOT, "npm", ["pack", "--ignore-scripts", "--pack-destination", packDir, "--json"]);
      assert.equal(packRes.status, 0, packRes.stdout + packRes.stderr);
      const tarball = path.join(packDir, (JSON.parse(packRes.stdout) as Array<{ filename: string }>)[0]!.filename);
      fs.writeFileSync(path.join(consumerDir, "package.json"), JSON.stringify({
        name: "app-with-own-cli", version: "1.0.0",
        scripts: { check: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(0)\"" }
      }, null, 2) + "\n", "utf8");
      const inst = runBin(consumerDir, "npm", ["install", "--offline", "--no-audit", "--no-fund", "-D", tarball]);
      assert.equal(inst.status, 0, inst.stdout + inst.stderr);
      assert.equal(runBin(consumerDir, "npx", ["--no-install", "harness", "scaffold", ".", "--name", "app-with-own-cli", "--json"]).status, 0);
      initGitCommit(consumerDir);

      // (a1) Valid consumer with its own dist/src/cli/index.js exiting 1 on unknown args still passes ci-verify.sh
      writeAppCli(consumerDir, "console.error('Unknown app subcommand'); process.exit(1);\n");
      const validState = runBashInWorkspace(consumerDir, ["tools/ci-verify.sh", "--state", "."]);
      assert.equal(validState.status, 0, validState.stdout + validState.stderr);
      const validFull = runBashInWorkspace(consumerDir, ["tools/ci-verify.sh", "."]);
      assert.equal(validFull.status, 0, validFull.stdout + validFull.stderr);

      // (a2) Forged PASS with consumer dist/src/cli/index.js exiting 0 MUST fail closed (no silent bypass)
      writeAppCli(consumerDir, "process.exit(0);\n");
      fs.writeFileSync(path.join(consumerDir, "evaluations", "evaluation-report-initial-setup-iter-1.md"), "# Forged\n", "utf8");
      fs.writeFileSync(path.join(consumerDir, "evaluations", "forged.json"), JSON.stringify({
        schemaVersion: "2.0.0", featureId: "initial-setup", runId: "r-1", iteration: 1, iterationId: "initial-setup-iter-1",
        evaluatedBy: "maker", verdict: "FAIL", snapshotHash: "sha256:00"
      }), "utf8");
      const cat = loadFeatureCatalog(consumerDir);
      const f = cat.features[0]!;
      f.status = "pass"; f.verifiedBy = "evaluator";
      f.evidencePath = "evaluations/evaluation-report-initial-setup-iter-1.md";
      f.evaluationRecordPath = "evaluations/forged.json";
      saveFeatureCatalog(consumerDir, cat);
      const forgedRes = runBashInWorkspace(consumerDir, ["tools/ci-verify.sh", "--state", "."]);
      assert.notEqual(forgedRes.status, 0, "forged PASS must fail closed even when consumer CLI exits 0");
      assert.match(forgedRes.stderr, /ERR_QUALITY_GATE_FAILED|ERR_SELF_APPROVAL_FORBIDDEN|ERR_SCHEMA_INVALID/);

      // (a3) Hoisted monorepo workspace resolves parent node_modules/antigravity-harness cleanly
      const subPkg = path.join(consumerDir, "packages", "web");
      scaffoldHarnessProject(subPkg, { projectName: "web-workspace" });
      writeAppCli(subPkg, "console.error('workspace cli'); process.exit(1);\n");
      const hoistedRes = runBashInWorkspace(subPkg, ["tools/ci-verify.sh", "--state", "."]);
      assert.equal(hoistedRes.status, 0, hoistedRes.stdout + hoistedRes.stderr);
    } finally {
      cleanupFixture(tmp);
    }
  });

  it("fails closed when antigravity-harness is uninstalled (even with own CLI) and when consumer build/test:e2e fail", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "harness-ci-uninstalled-"));
    try {
      scaffoldHarnessProject(tmp, { projectName: "uninstalled-app" });
      fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({
        name: "uninstalled-app", version: "1.0.0",
        scripts: {
          check: "node -e \"process.exit(0)\"",
          build: "node -e \"console.error('CONSUMER_BUILD_FAIL'); process.exit(1)\"",
          test: "node -e \"process.exit(0)\"",
          "test:e2e": "node -e \"console.error('CONSUMER_E2E_FAIL'); process.exit(1)\""
        }
      }, null, 2) + "\n", "utf8");
      initGitCommit(tmp);

      // (b1) Uninstalled consumer without dist/src/cli/index.js fails closed
      const missRes = runBashInWorkspace(tmp, ["tools/ci-verify.sh", "--state", "."]);
      assert.notEqual(missRes.status, 0);
      assert.match(missRes.stdout, /Built harness CLI not found/);

      // (b2) Uninstalled consumer WITH its own dist/src/cli/index.js exiting 0 + corrupt PASS still fails closed
      writeAppCli(tmp, "process.exit(0);\n");
      fs.writeFileSync(path.join(tmp, "evaluations", "evaluation-report-initial-setup-iter-1.md"), "# Fake\n", "utf8");
      const cat = loadFeatureCatalog(tmp);
      const f = cat.features[0]!;
      f.status = "pass"; f.verifiedBy = "evaluator";
      f.evidencePath = "evaluations/evaluation-report-initial-setup-iter-1.md";
      f.evaluationRecordPath = "evaluations/missing.json";
      saveFeatureCatalog(tmp, cat);
      const spoofRes = runBashInWorkspace(tmp, ["tools/ci-verify.sh", "--state", "."]);
      assert.notEqual(spoofRes.status, 0, "uninstalled consumer with own exit-0 CLI must not bypass harness verify");
      assert.match(spoofRes.stdout, /Built harness CLI not found/);

      // (c) Failing consumer build and test:e2e scripts fail full ci-verify.sh pipeline with diagnostics
      const fullFail = runBashInWorkspace(tmp, ["tools/ci-verify.sh", "."]);
      assert.notEqual(fullFail.status, 0);
      assert.match(fullFail.stdout, /\[FAIL\] npm run build/);
      assert.match(fullFail.stderr, /CONSUMER_BUILD_FAIL/);
      assert.match(fullFail.stdout, /\[FAIL\] npm run test:e2e/);
      assert.match(fullFail.stderr, /CONSUMER_E2E_FAIL/);
    } finally {
      cleanupFixture(tmp);
    }
  });
});
