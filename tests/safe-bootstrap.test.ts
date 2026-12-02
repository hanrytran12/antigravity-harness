import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import { runBootstrapVerification } from "../src/runtime/bootstrap-verifier.js";
import { computeSourceSnapshot } from "../src/shared/snapshot-hash.js";
import { cleanupFixture } from "./fixture-helper.js";

function createHarnessFixture(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const sub of ["docs", "evaluations", "skills/demo", "tools"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  const files = [
    "AGENTS.md", "ANTIGRAVITY.md", "progress.md", "session-handoff.md",
    "clean-state-checklist.md", "evaluator-rubric.md", "quality-document.md",
    "maker-prompt.md", "checker-prompt.md", "loop-state.md", ".gitignore",
    "docs/ARCHITECTURE.md", "docs/PRODUCT.md", "docs/RELIABILITY.md",
    "skills/demo/SKILL.md"
  ];
  for (const rel of files) {
    fs.writeFileSync(path.join(dir, rel), "# fixture\n", "utf8");
  }
  fs.writeFileSync(path.join(dir, "feature_list.json"), '{"project":"fixture","features":[]}\n', "utf8");
  fs.writeFileSync(path.join(dir, "init.sh"), "#!/usr/bin/env bash\nexit 0\n", { encoding: "utf8", mode: 0o755 });
  fs.writeFileSync(path.join(dir, "tools", "audit-harness.sh"), "#!/usr/bin/env bash\nexit 0\n", { encoding: "utf8", mode: 0o755 });
  return dir;
}

describe("SafeBootstrapVerification", () => {
  it("runs read-only generic verification, handles missing root, and enforces CLI flag scoping", () => {
    const dir = createHarnessFixture("harness-boot-gen-");
    try {
      const missing = runBootstrapVerification(path.join(dir, "does-not-exist"));
      assert.equal(missing.ok, false);
      assert.equal(missing.checks.length, 1);
      assert.equal(missing.checks[0]?.id, "dir:root");

      const before = computeSourceSnapshot(dir).snapshotHash;
      const rep = runBootstrapVerification(dir, { mode: "verify" });
      const after = computeSourceSnapshot(dir).snapshotHash;
      assert.equal(before, after);
      assert.equal(rep.ok, true);
      assert.equal(rep.counts.fail, 0);
      assert.equal(rep.counts.skip, 0);
      assert.equal(rep.counts.na, 1);
      assert.equal(rep.checks.find((c) => c.id === "node:project")?.status, "N/A");

      assert.equal(runCli(["bootstrap", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["bootstrap", "--verify-only", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["bootstrap", "--setup", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["bootstrap", "--setup", "--verify-only", "--root", dir, "--json"]).exitCode, 1);
      assert.equal(runCli(["status", "--setup", "--root", dir, "--json"]).exitCode, 1);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("fails closed on non-object JSON and missing or placeholder mandatory scripts", () => {
    const dir = createHarnessFixture("harness-boot-mand-");
    try {
      fs.writeFileSync(path.join(dir, "feature_list.json"), "[]\n", "utf8");
      fs.writeFileSync(path.join(dir, "package.json"), "null\n", "utf8");
      const nonObj = runBootstrapVerification(dir, { mode: "verify" });
      assert.equal(nonObj.ok, false);
      assert.equal(nonObj.checks.find((c) => c.id === "json:feature_list.json")?.status, "FAIL");
      assert.equal(nonObj.checks.find((c) => c.id === "json:package.json")?.status, "FAIL");

      fs.writeFileSync(path.join(dir, "feature_list.json"), '{"project":"p","features":[]}\n', "utf8");
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ name: "pkg", scripts: { test: 'echo "Error: no test specified" && exit 1' } }),
        "utf8"
      );
      const rep = runBootstrapVerification(dir, { mode: "verify" });
      assert.equal(rep.ok, false);
      assert.equal(rep.checks.find((c) => c.id === "npm:check")?.status, "FAIL");
      assert.equal(rep.checks.find((c) => c.id === "npm:test")?.status, "FAIL");
      assert.equal(rep.checks.find((c) => c.id === "npm:lint")?.status, "SKIP");
      assert.equal(rep.checks.find((c) => c.id === "node:deps")?.status, "N/A");
      assert.equal(runCli(["bootstrap", "--root", dir, "--json"]).exitCode, 1);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("never installs in verify or runCommands:false setup; setup enforces lockfile npm ci and surfaces failures", () => {
    const dir = createHarnessFixture("harness-boot-setup-");
    try {
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({
          name: "pkg",
          devDependencies: { typescript: "5.9.3" },
          scripts: { check: "tsc --noEmit", test: "node --test" }
        }),
        "utf8"
      );
      const executed: string[] = [];
      const mockRunner = (cmd: string, args: readonly string[]) => {
        executed.push(`${cmd} ${args.join(" ")}`);
        return { exitCode: 0, output: "ok" };
      };

      // Default verify fails closed without running npm install/ci
      const verifyRep = runBootstrapVerification(dir, { mode: "verify", runner: mockRunner });
      assert.equal(verifyRep.ok, false);
      assert.equal(verifyRep.checks.find((c) => c.id === "node:deps")?.status, "FAIL");
      assert.equal(verifyRep.checks.find((c) => c.id === "npm:check")?.status, "SKIP");
      assert.equal(executed.length, 0);

      // Setup without lockfile fails closed (both API and CLI --setup)
      const noLockRep = runBootstrapVerification(dir, { mode: "setup", runner: mockRunner });
      assert.equal(noLockRep.ok, false);
      assert.equal(noLockRep.checks.find((c) => c.id === "node:setup")?.status, "FAIL");
      assert.equal(runCli(["bootstrap", "--setup", "--root", dir, "--json"]).exitCode, 1);
      assert.equal(executed.length, 0);

      // Setup with npm-shrinkwrap.json + runCommands:false executes ZERO commands (no npm ci!) and returns ok:false
      fs.writeFileSync(path.join(dir, "npm-shrinkwrap.json"), '{"lockfileVersion":3}\n', "utf8");
      const deferred = runBootstrapVerification(dir, { mode: "setup", runCommands: false, runner: mockRunner });
      assert.equal(deferred.ok, false);
      assert.equal(deferred.checks.find((c) => c.id === "node:setup")?.status, "SKIP");
      assert.equal(deferred.checks.find((c) => c.id === "npm:check")?.status, "SKIP");
      assert.equal(executed.length, 0);

      // Failing npm ci fails closed and skips downstream scripts
      const ciFail = runBootstrapVerification(dir, {
        mode: "setup",
        runner: (cmd, args) => ({ exitCode: cmd === "npm" && args[0] === "ci" ? 1 : 0, output: "ci boom" })
      });
      assert.equal(ciFail.ok, false);
      assert.equal(ciFail.checks.find((c) => c.id === "node:setup")?.status, "FAIL");
      assert.equal(ciFail.checks.find((c) => c.id === "npm:check")?.status, "SKIP");

      // Passing npm ci with npm-shrinkwrap.json executes npm ci -> check -> test
      const okRep = runBootstrapVerification(dir, { mode: "setup", runner: mockRunner });
      assert.equal(okRep.ok, true);
      assert.deepEqual(executed, ["npm ci", "npm run check", "npm run test"]);
      assert.equal(okRep.checks.find((c) => c.id === "npm:lint")?.status, "SKIP");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("detects non-executable scripts, CRLF scripts, and failing mandatory commands cleanly", () => {
    const dir = createHarnessFixture("harness-boot-crlf-");
    try {
      fs.writeFileSync(path.join(dir, "init.sh"), "#!/usr/bin/env bash\r\nexit 0\r\n", { encoding: "utf8", mode: 0o755 });
      const auditScript = path.join(dir, "tools", "audit-harness.sh");
      fs.writeFileSync(auditScript, "echo no-shebang\n", { encoding: "utf8", mode: 0o644 });
      if (process.platform !== "win32") fs.chmodSync(auditScript, 0o644);
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ name: "pkg", scripts: { check: "tsc --noEmit", test: "node --test", lint: "eslint ." } }),
        "utf8"
      );
      const rep = runBootstrapVerification(dir, {
        mode: "verify",
        runner: (_cmd, args) => ({ exitCode: args[1] === "check" ? 1 : 0, output: "err" })
      });
      assert.equal(rep.ok, false);
      assert.equal(rep.checks.find((c) => c.id === "script:init.sh:lf")?.status, "FAIL");
      assert.equal(rep.checks.find((c) => c.id === "script:tools/audit-harness.sh:exec")?.status, "FAIL");
      assert.equal(rep.checks.find((c) => c.id === "npm:check")?.status, "FAIL");
      assert.equal(rep.checks.find((c) => c.id === "npm:test")?.status, "PASS");
      assert.equal(rep.checks.find((c) => c.id === "npm:lint")?.status, "PASS");
    } finally {
      cleanupFixture(dir);
    }
  });
});
