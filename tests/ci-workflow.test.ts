import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runBootstrapVerification } from "../src/runtime/bootstrap-verifier.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { createIdleRuntimeState, loadFeatureCatalog, saveFeatureCatalog, saveRuntimeState } from "../src/runtime/state-store.js";
import { getLockPath } from "../src/shared/lock-inspector.js";
import { advanceToSubmitted, cleanupFixture, createE2eWorkspace, runBashInWorkspace, writeVerdictArtifacts } from "./e2e-helper.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORKFLOW_PATH = path.join(REPO_ROOT, ".github", "workflows", "harness-ci.yml");
const CI_SCRIPT_PATH = path.join(REPO_ROOT, "tools", "ci-verify.sh");
const CI_DOC_PATH = path.join(REPO_ROOT, "docs", "CI-ENFORCEMENT.md");

function chmodExec(filePath: string): void {
  if (process.platform !== "win32") fs.chmodSync(filePath, 0o755);
}

function prepareCiFixture(scripts?: Record<string, string>): string {
  const dir = createE2eWorkspace({
    prefix: "ci-full-",
    withFullHarness: true,
    packageScripts: scripts ?? {
      check: "node -e \"process.exit(0)\"", build: "node -e \"process.exit(0)\"",
      test: "node -e \"process.exit(0)\"", "test:e2e": "node -e \"process.exit(0)\""
    }
  });
  fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
  fs.copyFileSync(WORKFLOW_PATH, path.join(dir, ".github", "workflows", "harness-ci.yml"));
  fs.copyFileSync(CI_SCRIPT_PATH, path.join(dir, "tools", "ci-verify.sh"));
  chmodExec(path.join(dir, "tools", "ci-verify.sh"));
  for (const stub of ["tools/test-init.sh", "tools/test-audit-harness.sh"]) {
    const p = path.join(dir, stub);
    fs.writeFileSync(p, "#!/usr/bin/env bash\nexit 0\n", "utf8");
    chmodExec(p);
  }
  return dir;
}

describe("CIQualityEnforcement", () => {
  it("defines valid least-privilege cross-platform GitHub Actions workflow with all mandatory gates", () => {
    const yaml = fs.readFileSync(WORKFLOW_PATH, "utf8");
    assert.ok(!yaml.includes("\r") && yaml.trimEnd().split("\n").length < 200);
    assert.match(yaml, /^name:\s*Harness CI$/m);
    assert.match(yaml, /permissions:\s*\n\s*contents:\s*read/);
    assert.match(yaml, /cancel-in-progress:\s*\$\{\{\s*github\.ref\s*!=\s*'refs\/heads\/main'\s*\}\}/);
    assert.match(yaml, /timeout-minutes:\s*\d+/);
    assert.match(yaml, /ubuntu-latest/);
    assert.match(yaml, /windows-latest/);
    assert.match(yaml, /npm ci/);
    assert.doesNotMatch(yaml, /continue-on-error:\s*["']?(true|yes|on|1)/i);
    for (const cmd of [
      "bash tools/ci-verify.sh --static .", "npm run check", "npm run build", "npm test", "npm run test:e2e",
      "bash init.sh", "node dist/src/cli/index.js bootstrap --verify-only --json",
      "bash tools/test-init.sh", "bash tools/test-audit-harness.sh", "bash tools/ci-verify.sh --state ."
    ]) assert.ok(yaml.includes(cmd), `missing mandatory gate command: ${cmd}`);
  });

  it("documents required status checks and honest manual branch protection without claiming remote config", () => {
    const doc = fs.readFileSync(CI_DOC_PATH, "utf8");
    assert.ok(!doc.includes("\r") && doc.trimEnd().split("\n").length < 200);
    assert.ok(doc.includes("Harness Quality Gate (ubuntu-latest)"));
    assert.ok(doc.includes("Harness Quality Gate (windows-latest)"));
    assert.match(doc, /NOT.*remotely configured/i);
  });

  it("runs ci-verify.sh full pipeline accurately (passes clean fixture, fails when early gate fails before passing last gate)", () => {
    assert.equal(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--help"]).status, 0);
    assert.equal(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", "."]).status, 0);
    assert.notEqual(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--bogus"]).status, 0);
    assert.notEqual(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", "--state"]).status, 0);
    const okDir = prepareCiFixture();
    const failEarlyDir = prepareCiFixture({
      check: "node -e \"console.error('CHECK_BROKEN'); process.exit(1)\"",
      build: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(0)\"", "test:e2e": "node -e \"process.exit(0)\""
    });
    try {
      const passRes = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", okDir]);
      assert.equal(passRes.status, 0, passRes.stdout + passRes.stderr);
      const failRes = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", failEarlyDir]);
      assert.notEqual(failRes.status, 0, "early failing gate must fail CI even when last gate passes");
      assert.match(failRes.stdout, /\[FAIL\] npm run check/);
      assert.match(failRes.stderr, /CHECK_BROKEN/);
    } finally {
      cleanupFixture(okDir); cleanupFixture(failEarlyDir);
    }
  });

  it("fails CI static gate with diagnostics on missing init.sh, syntax errors, CRLF (.sh/.yml/.ts), bad YAML, and continue-on-error variants", () => {
    const dir = prepareCiFixture();
    try {
      const wf = path.join(dir, ".github", "workflows", "harness-ci.yml");
      const initFile = path.join(dir, "init.sh");
      const origWf = fs.readFileSync(wf, "utf8"), origInit = fs.readFileSync(initFile, "utf8");
      fs.unlinkSync(initFile);
      const rMiss = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]);
      assert.notEqual(rMiss.status, 0); assert.match(rMiss.stdout, /Missing required script: init\.sh/);

      fs.writeFileSync(initFile, "#!/usr/bin/env bash\nif [[ true; then\n", "utf8"); chmodExec(initFile);
      const rSyn = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]);
      assert.notEqual(rSyn.status, 0); assert.match(rSyn.stdout, /bash -n syntax error: init\.sh/);

      fs.writeFileSync(initFile, origInit.replace(/\n/g, "\r\n"), "utf8");
      const rCrSh = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]);
      assert.notEqual(rCrSh.status, 0); assert.match(rCrSh.stdout, /CRLF line endings in init\.sh/);
      fs.writeFileSync(initFile, origInit, "utf8"); chmodExec(initFile);

      fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const x = 1;\r\n", "utf8");
      const rCrTs = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]);
      assert.notEqual(rCrTs.status, 0); assert.match(rCrTs.stdout, /CRLF line endings in src\/index\.ts/);
      fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const x = 1;\n", "utf8");

      fs.writeFileSync(wf, origWf.replace(/\n/g, "\r\n"), "utf8");
      const rCrWf = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]);
      assert.notEqual(rCrWf.status, 0); assert.match(rCrWf.stdout, /CRLF line endings in \.github\/workflows\/harness-ci\.yml/);

      // Explicit literal `continue-on-error: false` is permitted; any non-false value (including `${{ true }}`) is rejected
      fs.writeFileSync(wf, `${origWf}\n      - name: StrictStep\n        continue-on-error: false\n        run: exit 0\n`, "utf8");
      assert.equal(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]).status, 0);

      for (const bad of [
        `${origWf}\n      - name: B1\n        continue-on-error: True\n        run: exit 1\n`,
        `${origWf}\n      - name: B2\n        continue-on-error: "true"\n        run: exit 1\n`,
        `${origWf}\n      - name: B3\n        continue-on-error: \${{ true }}\n        run: exit 1\n`,
        "name: Broken\non: push\njobs:\n  bad_tab: [unclosed\n"
      ]) {
        fs.writeFileSync(wf, bad, "utf8");
        const rBad = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]);
        assert.notEqual(rBad.status, 0); assert.match(rBad.stdout, /\[FAIL\] Workflow/);
      }
    } finally {
      cleanupFixture(dir);
    }
  });

  it("fails CI state gate with diagnostics on unauthorized PASS, unmasked forged FAIL record, stale lock, dual review, corrupt JSON, and failing tests", () => {
    const dir = prepareCiFixture();
    try {
      assert.equal(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]).status, 0);
      const cat = loadFeatureCatalog(dir);
      const fA = cat.features.find((f) => f.id === "feat-a")!;
      fA.status = "pass"; fA.verifiedBy = "maker"; fA.evidencePath = "evaluations/evaluation-report-legacy-iter-1.md";
      saveFeatureCatalog(dir, cat);
      const rMaker = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]);
      assert.notEqual(rMaker.status, 0); assert.match(rMaker.stderr, /ERR_SELF_APPROVAL_FORBIDDEN/);

      // Unmasked forged FAIL record check with IDLE runtime state
      fA.status = "pending"; fA.verifiedBy = null; fA.evidencePath = null; saveFeatureCatalog(dir, cat);
      const sub = advanceToSubmitted(new RuntimeController(dir), "feat-a");
      const { reportPath, recordPath } = writeVerdictArtifacts(dir, {
        featureId: "feat-a", runId: sub.runId, iteration: 1, snapshotHash: sub.snapshotHash ?? "", verdict: "FAIL"
      });
      saveRuntimeState(dir, createIdleRuntimeState());
      const tCat = loadFeatureCatalog(dir);
      const tf = tCat.features.find((f) => f.id === "feat-a")!;
      tf.status = "pass"; tf.verifiedBy = "evaluator"; tf.evidencePath = reportPath;
      tf.evaluationRecordPath = recordPath; tf.lastRunId = sub.runId; tf.snapshotHash = sub.snapshotHash ?? undefined; tf.loopIterations = 1;
      saveFeatureCatalog(dir, tCat);
      const rForged = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]);
      assert.notEqual(rForged.status, 0);
      assert.match(rForged.stderr, /ERR_QUALITY_GATE_FAILED/);
      assert.doesNotMatch(rForged.stderr, /ERR_STATE_INCONSISTENT/);

      tf.status = "pending-review"; tf.verifiedBy = null; tf.evidencePath = null; delete tf.evaluationRecordPath; delete tf.lastRunId; delete tf.snapshotHash;
      tCat.features.find((f) => f.id === "feat-b")!.status = "pending-review";
      saveFeatureCatalog(dir, tCat);
      const rDual = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]);
      assert.notEqual(rDual.status, 0); assert.match(rDual.stderr, /ERR_CONCURRENT_FEATURE/);

      tf.status = "pending"; tCat.features.find((f) => f.id === "feat-b")!.status = "pending"; saveFeatureCatalog(dir, tCat);
      fs.writeFileSync(getLockPath(dir), JSON.stringify({ lockId: "stale", pid: 999999, hostname: "t", featureId: "feat-a", runId: "r", acquiredAt: "2020-01-01T00:00:00Z", heartbeatAt: "2020-01-01T00:00:00Z", ttlMs: 1000 }), "utf8");
      const rLock = runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]);
      assert.notEqual(rLock.status, 0); assert.match(rLock.stderr, /ERR_LOCK_HELD|Stale workspace lock/);

      fs.writeFileSync(path.join(dir, "feature_list.json"), "{ invalid", "utf8");
      assert.notEqual(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]).status, 0);
    } finally {
      cleanupFixture(dir);
    }
    const failDir = prepareCiFixture({ check: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(1)\"" });
    try {
      assert.equal(runBootstrapVerification(failDir, { mode: "verify", runCommands: true }).ok, false);
      assert.notEqual(runBashInWorkspace(failDir, ["init.sh"]).status, 0);
    } finally {
      cleanupFixture(failDir);
    }
  });
});
