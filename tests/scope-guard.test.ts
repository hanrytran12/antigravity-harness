import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import {
  approveScopeExpansion,
  assertSafeScopePattern,
  checkFeatureScope,
  collectAllowedScopePatterns,
  detectChangedFiles,
  matchesGlobPattern
} from "../src/runtime/scope-guard.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo } from "./fixture-helper.js";

describe("ScopeGuardEnforcement", () => {
  it("matches globs accurately (?, metachars, **, **/) and rejects control chars, ***, colons, and traversal", () => {
    assert.equal(matchesGlobPattern("src/runtime/scope-guard.ts", "src/runtime/*.ts"), true);
    assert.equal(matchesGlobPattern("src/runtime/nested/deep.ts", "src/runtime/*.ts"), false);
    assert.equal(matchesGlobPattern("src/runtime/nested/deep.ts", "src/**"), true);
    assert.equal(matchesGlobPattern("src/a/b/c.ts", "src/**/*.ts"), true);
    assert.equal(matchesGlobPattern("src/c.ts", "src/**/*.ts"), true);
    assert.equal(matchesGlobPattern("src/a1.ts", "src/a?.ts"), true);
    assert.equal(matchesGlobPattern("src/a12.ts", "src/a?.ts"), false);
    assert.equal(matchesGlobPattern("src/a+b(1).ts", "src/a+b(1).ts"), true);
    assert.equal(matchesGlobPattern(".harness/runtime-state.json", ".harness/**"), true);

    for (const bad of ["../**", "src/\u0002", "src/\u0001", "src/***/a.ts", "src/foo.ts:stream", "C:/win.ini", ""]) {
      assert.throws(() => assertSafeScopePattern(bad), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT", bad);
    }
    assert.throws(() => matchesGlobPattern("../etc/passwd", "src/**"), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
  });

  it("detects out-of-scope edits, blocks Maker/runtime/tampered scope approvals, and allows human approvals", () => {
    const dir = createFixtureRepo("harness-scope-check-");
    try {
      fs.writeFileSync(
        path.join(dir, "plans", "feat-a.md"),
        "# Plan\n\n## Planned Files\n- `src/runtime/feat-a.ts` (note: see `https://example.com` and `ctrl.verify()`)\n- `tests/feat-a.test.ts`\n- `./src/runtime/`\n",
        "utf8"
      );
      // No active run -> CLI scope-check/scope-approve fail cleanly
      assert.equal(runCli(["scope-check", "--files", "src/a.ts", "--root", dir, "--json"]).exitCode, 1);
      assert.equal(runCli(["scope-approve", "--file", "src/a.ts", "--reason", "r", "--root", dir, "--json"]).exitCode, 1);

      const ctrl = new RuntimeController(dir);
      ctrl.startFeature("feat-a");

      // In-scope files (including normalized ./src/runtime/ -> src/runtime/**) pass without markdown crashes
      const ok = checkFeatureScope(dir, {
        changedFiles: ["src/runtime/feat-a.ts", "src/runtime/sub/x.ts", "tests/feat-a.test.ts", "feature_list.json"]
      });
      assert.equal(ok.inScope, true);
      assert.equal(runCli(["scope-check", "--files", " , ", "--root", dir, "--json"]).exitCode, 1);

      // Unexpected file fails closed with ERR_SCOPE_VIOLATION
      const cliFail = runCli(["scope-check", "--files", "src/unrelated/secret.ts", "--root", dir, "--json"]);
      assert.equal(cliFail.exitCode, 1);
      assert.equal((cliFail.payload as { code: string }).code, "ERR_SCOPE_VIOLATION");

      // Maker & runtime roles cannot approve scope expansion; blank reason rejected
      assert.throws(() => approveScopeExpansion(dir, ["src/unrelated/secret.ts"], "need", "maker"), (e) => isHarnessError(e) && e.code === "ERR_SELF_APPROVAL_FORBIDDEN");
      assert.throws(() => approveScopeExpansion(dir, ["src/unrelated/secret.ts"], "need", "runtime"), (e) => isHarnessError(e) && e.code === "ERR_SELF_APPROVAL_FORBIDDEN");
      assert.equal(runCli(["scope-approve", "--file", "src/a.ts", "--reason", "   ", "--root", dir, "--json"]).exitCode, 1);
      assert.equal(runCli(["scope-approve", "--file", "../escape.ts", "--reason", "ok", "--root", dir, "--json"]).exitCode, 1);

      // Persisted tampered Maker approval rejected by BOTH loadRuntimeState() AND defense-in-depth collectAllowedScopePatterns()
      const featA = loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")!;
      const liveRun = loadRuntimeState(dir).activeRun!;
      assert.throws(
        () =>
          collectAllowedScopePatterns(dir, featA, {
            ...liveRun,
            approvedScopeExpansions: [{ timestamp: "2026-12-02T00:00:00Z", files: ["src/secret/**"], reason: "forged", approvedBy: "maker" }]
          }),
        (e) => isHarnessError(e) && e.code === "ERR_SELF_APPROVAL_FORBIDDEN"
      );
      const statePath = path.join(dir, ".harness", "runtime-state.json");
      const origState = fs.readFileSync(statePath, "utf8");
      const tampered = JSON.parse(origState) as { activeRun: Record<string, unknown> };
      tampered.activeRun.approvedScopeExpansions = [{ timestamp: "not-a-date", files: ["src/secret/**"], reason: "", approvedBy: "maker" }];
      fs.writeFileSync(statePath, JSON.stringify(tampered), "utf8");
      assert.throws(() => loadRuntimeState(dir), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");
      fs.writeFileSync(statePath, origState, "utf8");

      // Explicit human approval via CLI authorizes expansion cleanly
      assert.equal(
        runCli(["scope-approve", "--file", "src/unrelated/secret.ts", "--reason", "shared helper", "--root", dir, "--json"]).exitCode,
        0
      );
      assert.equal(checkFeatureScope(dir, { changedFiles: ["src/unrelated/secret.ts"] }).inScope, true);
      assert.equal(ctrl.verify().valid, true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("fails closed in non-git dirs and accurately detects git renames, deletes, spaces, and non-ASCII paths", () => {
    const dir = createFixtureRepo("harness-scope-git-");
    try {
      fs.writeFileSync(path.join(dir, "plans", "feat-a.md"), "# Plan without files\n", "utf8");
      const ctrl = new RuntimeController(dir);
      ctrl.startFeature("feat-a");

      // Non-git workspace MUST fail closed (never silently return inScope: true!)
      assert.throws(() => detectChangedFiles(dir), (e) => isHarnessError(e) && e.code === "ERR_SCOPE_VIOLATION");
      assert.throws(() => checkFeatureScope(dir), (e) => isHarnessError(e) && e.code === "ERR_SCOPE_VIOLATION");
      assert.equal(runCli(["scope-check", "--root", dir, "--json"]).exitCode, 1);

      // Empty declared scope with explicit changedFiles fails closed
      assert.equal(checkFeatureScope(dir, { changedFiles: ["src/unexpected.ts"] }).inScope, false);

      // Real git repo: commit baseline, then create rename, delete, space, and non-ASCII UTF-8 paths
      const cat = loadFeatureCatalog(dir);
      cat.features.find((f) => f.id === "feat-a")!.scopeGlobs = ["src/allowed/**"];
      saveFeatureCatalog(dir, cat);
      execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "Tester"], { cwd: dir, stdio: "ignore" });
      fs.mkdirSync(path.join(dir, "src", "allowed"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "allowed", "old.ts"), "export const a = 1;\n", "utf8");
      fs.writeFileSync(path.join(dir, "src", "allowed", "del.ts"), "export const d = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });

      execFileSync("git", ["mv", "src/allowed/old.ts", "src/allowed/renamed.ts"], { cwd: dir, stdio: "ignore" });
      execFileSync("git", ["rm", "-q", "src/allowed/del.ts"], { cwd: dir, stdio: "ignore" });
      fs.writeFileSync(path.join(dir, "src", "allowed", "my file.ts"), "export const s = 1;\n", "utf8");
      fs.mkdirSync(path.join(dir, "src", "extra"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "extra", "café.ts"), "export const c = 1;\n", "utf8");

      const detected = detectChangedFiles(dir);
      assert.equal(detected.includes("src/allowed/old.ts"), true);
      assert.equal(detected.includes("src/allowed/renamed.ts"), true);
      assert.equal(detected.includes("src/allowed/del.ts"), true);
      assert.equal(detected.includes("src/allowed/my file.ts"), true);
      assert.equal(detected.includes("src/extra/café.ts"), true);
      const gitCheck = checkFeatureScope(dir);
      assert.equal(gitCheck.inScope, false);
      assert.deepEqual(gitCheck.violations, ["src/extra/café.ts"]);
    } finally {
      cleanupFixture(dir);
    }
  });
});
