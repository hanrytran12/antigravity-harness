import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import {
  assertPlanningReady,
  buildStartupContextManifest,
  extractPlannedFiles,
  getContextManifestPath,
  selectNextEligibleFeature
} from "../src/runtime/context-planner.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog, saveRuntimeState } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo } from "./fixture-helper.js";

describe("ContextAndPlanningManagement", () => {
  it("blocks planning->implementing and retrying->implementing when acceptanceCriteria or plan is missing/empty", () => {
    const dir = createFixtureRepo("harness-plan-gate-");
    try {
      const ctrl = new RuntimeController(dir);
      // 1. Missing plan file -> ERR_PLAN_REQUIRED
      fs.rmSync(path.join(dir, "plans", "feat-a.md"));
      ctrl.startFeature("feat-a");
      assert.throws(() => ctrl.transitionPhase("implementing"), (e) => isHarnessError(e) && e.code === "ERR_PLAN_REQUIRED");

      // 2. Empty/whitespace-only plan file -> ERR_PLAN_REQUIRED and activePlanPath === null in manifest
      fs.writeFileSync(path.join(dir, "plans", "feat-a.md"), "   \n\t\n", "utf8");
      assert.equal(buildStartupContextManifest(dir).activePlanPath, null);
      assert.throws(() => ctrl.transitionPhase("implementing"), (e) => isHarnessError(e) && e.code === "ERR_PLAN_REQUIRED");

      // 3. Valid plan file but empty acceptanceCriteria -> ERR_PLAN_REQUIRED
      fs.writeFileSync(path.join(dir, "plans", "feat-a.md"), "# Plan\n## Planned Files\n- `src/a.ts`\n", "utf8");
      const cat = loadFeatureCatalog(dir);
      cat.features.find((f) => f.id === "feat-a")!.acceptanceCriteria = [];
      saveFeatureCatalog(dir, cat);
      assert.throws(() => ctrl.transitionPhase("implementing"), (e) => isHarnessError(e) && e.code === "ERR_PLAN_REQUIRED");

      // 4. Both criteria + valid plan -> succeeds, then retrying->implementing without plan fails closed
      cat.features.find((f) => f.id === "feat-a")!.acceptanceCriteria = ["criterion 1"];
      saveFeatureCatalog(dir, cat);
      const ready = assertPlanningReady(dir, cat.features.find((f) => f.id === "feat-a")!);
      assert.deepEqual(ready.plannedFiles, ["src/a.ts"]);
      assert.equal(ctrl.transitionPhase("implementing").phase, "implementing");
      const st = loadRuntimeState(dir);
      saveRuntimeState(dir, { ...st, activeRun: { ...st.activeRun!, phase: "retrying" } });
      fs.rmSync(path.join(dir, "plans", "feat-a.md"));
      assert.throws(() => ctrl.transitionPhase("implementing"), (e) => isHarnessError(e) && e.code === "ERR_PLAN_REQUIRED");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("rejects symlinked plans/ and plan files atomically on startFeature and rejects unsafe feature ids", () => {
    const dir = createFixtureRepo("harness-plan-sym-");
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "harness-plan-ext-"));
    try {
      const cat = loadFeatureCatalog(dir);
      const featA = cat.features.find((f) => f.id === "feat-a")!;
      assert.throws(() => assertPlanningReady(dir, { ...featA, id: "../evil" }), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");

      // Unsafe featureId inside catalog fails closed in buildStartupContextManifest (does not silently return null)
      const evilCatalog = { ...cat, features: [{ ...featA, id: "../evil", dependencies: [] }] };
      assert.throws(() => buildStartupContextManifest(dir, { catalog: evilCatalog }), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");

      // 1. Symlinked plan entry inside real plans/
      fs.writeFileSync(path.join(outside, "feat-a.md"), "# external plan\n", "utf8");
      fs.rmSync(path.join(dir, "plans", "feat-a.md"));
      fs.symlinkSync(outside, path.join(dir, "plans", "feat-a.md"), process.platform === "win32" ? "junction" : "dir");
      assert.throws(() => assertPlanningReady(dir, featA), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");

      // 2. Symlinked plans/ root: startFeature fails atomically with ZERO orphaned runtime-state or lastRunId
      fs.rmSync(path.join(dir, "plans"), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(dir, "plans"), process.platform === "win32" ? "junction" : "dir");
      const ctrl = new RuntimeController(dir);
      assert.throws(() => ctrl.startFeature("feat-a"), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
      assert.equal(loadRuntimeState(dir).activeRun, null);
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.lastRunId, undefined);
      assert.throws(() => buildStartupContextManifest(dir), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
    } finally {
      cleanupFixture(dir);
      cleanupFixture(outside);
    }
  });

  it("blocks unresolved dependencies, rejects corrupt schema fields, and keeps context read-only unless --persist", () => {
    const dir = createFixtureRepo("harness-ctx-manifest-");
    try {
      fs.writeFileSync(path.join(dir, "AGENTS.md"), "# AGENTS\n", "utf8");
      fs.writeFileSync(path.join(dir, "session-handoff.md"), "# Handoff\n", "utf8");
      fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
      fs.writeFileSync(path.join(dir, "docs", "ARCHITECTURE.md"), "# Arch\n", "utf8");

      // Corrupt acceptanceCriteria / scopeGlobs rejected by loadFeatureCatalog
      const rawPath = path.join(dir, "feature_list.json");
      const origRaw = fs.readFileSync(rawPath, "utf8");
      const bad1 = JSON.parse(origRaw) as { features: Array<Record<string, unknown>> };
      bad1.features[1]!.acceptanceCriteria = "not-an-array";
      fs.writeFileSync(rawPath, JSON.stringify(bad1), "utf8");
      assert.throws(() => loadFeatureCatalog(dir), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");
      bad1.features[1]!.acceptanceCriteria = ["ok"];
      bad1.features[1]!.scopeGlobs = ["   "];
      fs.writeFileSync(rawPath, JSON.stringify(bad1), "utf8");
      assert.throws(() => loadFeatureCatalog(dir), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");
      fs.writeFileSync(rawPath, origRaw, "utf8");

      // Read-only context does NOT create .harness/context-manifest.json
      assert.equal(runCli(["context", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(fs.existsSync(getContextManifestPath(dir)), false);

      const sel = selectNextEligibleFeature(dir);
      assert.equal(sel.nextFeature?.id, "feat-a");
      assert.deepEqual(sel.blocked, [{ featureId: "feat-b", unresolvedDependencies: ["feat-a"] }]);

      const ctrl = new RuntimeController(dir);
      assert.throws(() => ctrl.startFeature("feat-b"), (e) => isHarnessError(e) && e.code === "ERR_DEPENDENCY_UNRESOLVED");
      ctrl.startFeature("feat-a");
      assert.equal(fs.existsSync(getContextManifestPath(dir)), true);

      const cli = runCli(["context", "--persist", "--root", dir, "--json"]);
      assert.equal(cli.exitCode, 0);
      assert.equal(runCli(["status", "--persist", "--root", dir, "--json"]).exitCode, 1);

      // Markdown extractor safely normalizes dirs/./ and ignores URLs, code calls, versions, bare dots
      const md = "## Planned Files\n- `src/runtime/`\n- `./src/a.ts`\n- `https://example.com`\n- `ctrl.verify()`\n- `v2.0.0`\n- `.`\n";
      assert.deepEqual(extractPlannedFiles(md), ["src/runtime/**", "src/a.ts"]);
    } finally {
      cleanupFixture(dir);
    }
  });
});
