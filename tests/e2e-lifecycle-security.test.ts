import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { AntigravityRuntimeAdapter } from "../src/adapters/antigravity-adapter.js";
import { runCli } from "../src/cli/index.js";
import { runBootstrapVerification } from "../src/runtime/bootstrap-verifier.js";
import { selectNextEligibleFeature } from "../src/runtime/context-planner.js";
import { archiveCompletedRunEvents, getActiveEventsDir } from "../src/runtime/event-logger.js";
import { reconstructRunTimeline } from "../src/runtime/event-summary.js";
import { runBoundedReviewCycle } from "../src/runtime/review-orchestrator.js";
import { approveScopeExpansion, checkFeatureScope } from "../src/runtime/scope-guard.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { computeSourceSnapshot } from "../src/shared/snapshot-hash.js";
import {
  advanceToSubmitted,
  cleanupFixture,
  createDirLink,
  createE2eWorkspace,
  createMockCheckerExecutor,
  runBashInWorkspace,
  writeVerdictArtifacts
} from "./e2e-helper.js";

describe("E2E Security, Bootstrap & Full Completion (S17-S20)", () => {
  it("S17: blocks path traversal and symlink escapes across evaluations, plans, and events atomically", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s17-" });
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-s17-out-"));
    try {
      const ctrl = new RuntimeController(dir);
      advanceToSubmitted(ctrl, "feat-a");
      for (const bad of ["../outside.json", "/etc/passwd", "C:/Windows/evil.json", "evaluations/../outside.json"]) {
        assert.throws(() => ctrl.applyQualityGate(bad), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
      }

      // Symlinked evaluations/ directory -> rejected
      fs.rmSync(path.join(dir, "evaluations"), { recursive: true, force: true });
      createDirLink(outside, path.join(dir, "evaluations"));
      assert.throws(
        () => ctrl.applyQualityGate("evaluations/evaluation-record-feat-a-iter-1.json"),
        (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT"
      );

      // Fresh workspace: symlinked plans/ and .harness/events/ fail atomically on startFeature
      const dir2 = createE2eWorkspace({ prefix: "e2e-s17b-" });
      try {
        fs.rmSync(path.join(dir2, "plans"), { recursive: true, force: true });
        createDirLink(outside, path.join(dir2, "plans"));
        assert.throws(() => new RuntimeController(dir2).startFeature("feat-a"), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
        assert.equal(loadRuntimeState(dir2).activeRun, null);

        fs.rmSync(path.join(dir2, "plans"), { recursive: true, force: true });
        fs.mkdirSync(path.join(dir2, "plans"), { recursive: true });
        fs.writeFileSync(path.join(dir2, "plans", "feat-a.md"), "# Plan\n## Planned Files\n- `src/**`\n", "utf8");
        fs.mkdirSync(path.join(dir2, ".harness"), { recursive: true });
        createDirLink(outside, getActiveEventsDir(dir2));
        assert.throws(() => new RuntimeController(dir2).startFeature("feat-a"), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
        assert.equal(loadRuntimeState(dir2).activeRun, null);
      } finally {
        cleanupFixture(dir2);
      }
    } finally {
      cleanupFixture(dir);
      cleanupFixture(outside);
    }
  });

  it("S18: detects unauthorized post-approval source changes and out-of-scope edits, blocking Maker self-approval", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s18-" });
    try {
      const ctrl = new RuntimeController(dir);
      const sub = advanceToSubmitted(ctrl, "feat-a");
      const { recordPath } = writeVerdictArtifacts(dir, {
        featureId: "feat-a", runId: sub.runId, iteration: 1, snapshotHash: sub.snapshotHash ?? "", verdict: "PASS"
      });
      ctrl.applyQualityGate(recordPath);
      const approvedHash = loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")!.snapshotHash;
      assert.equal(computeSourceSnapshot(dir).snapshotHash, approvedHash);

      // Post-approval source change breaks hash binding
      fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const version = \"unauthorized-edit\";\n", "utf8");
      assert.notEqual(computeSourceSnapshot(dir).snapshotHash, approvedHash);

      // Active run out-of-scope edit fails scope-check and Maker cannot self-approve expansion
      ctrl.startFeature("feat-b");
      ctrl.transitionPhase("implementing");
      fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
      fs.writeFileSync(path.join(dir, "docs", "rogue.md"), "# Out of scope\n", "utf8");
      const report = checkFeatureScope(dir);
      assert.equal(report.inScope, false);
      assert.ok(report.violations.includes("docs/rogue.md"));
      assert.equal(runCli(["scope-check", "--root", dir, "--json"]).exitCode, 1);
      assert.throws(
        () => approveScopeExpansion(dir, ["docs/rogue.md"], "trying to bypass", "maker"),
        (e) => isHarnessError(e) && e.code === "ERR_SELF_APPROVAL_FORBIDDEN"
      );
      approveScopeExpansion(dir, ["docs/rogue.md"], "explicit human approval", "human");
      assert.equal(checkFeatureScope(dir).inScope, true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S19: fails closed when mandatory verification commands are missing or placeholders (runtime + real init.sh)", () => {
    const dir = createE2eWorkspace({
      prefix: "e2e-s19-",
      withFullHarness: true,
      packageScripts: { test: "echo \"Error: no test specified\" && exit 1" }
    });
    try {
      const boot = runBootstrapVerification(dir, { mode: "verify", runCommands: true });
      assert.equal(boot.ok, false);
      assert.ok(boot.checks.some((c) => c.id === "npm:check" && c.status === "FAIL"));
      assert.ok(boot.checks.some((c) => c.id === "npm:test" && c.status === "FAIL"));

      const sh = runBashInWorkspace(dir, ["init.sh"]);
      assert.notEqual(sh.status, 0);
      assert.match(sh.stdout + sh.stderr, /FAIL|missing|placeholder/i);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S20: completes all dependent features cleanly, passes verify + real audit-harness.sh, and archives event logs", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s20-", withFullHarness: true });
    try {
      const ctrl = new RuntimeController(dir);
      const adapter = new AntigravityRuntimeAdapter(dir, {
        executor: createMockCheckerExecutor(dir, () => "PASS")
      });
      const runIds: string[] = [];
      for (const featureId of ["feat-a", "feat-b"]) {
        assert.equal(selectNextEligibleFeature(dir).nextFeature?.id, featureId);
        const sub = advanceToSubmitted(ctrl, featureId);
        runIds.push(sub.runId);
        const cycle = await runBoundedReviewCycle(dir, adapter);
        assert.equal(cycle.status, "passed");
      }
      assert.equal(selectNextEligibleFeature(dir).nextFeature, null);
      const verification = ctrl.verify();
      assert.equal(verification.valid, true);
      assert.deepEqual(verification.featureCounts, { pending: 0, "pending-review": 0, failed: 0, pass: 3 });

      const audit = runBashInWorkspace(dir, ["tools/audit-harness.sh", "."]);
      assert.equal(audit.status, 0, audit.stdout + audit.stderr);
      assert.match(audit.stdout, /Audit Result: PASSED/);

      for (const runId of runIds) {
        const archived = archiveCompletedRunEvents(dir, { runId });
        assert.deepEqual(archived.archivedRunIds, [runId]);
        assert.equal(reconstructRunTimeline(dir, runId).latestPhase, "completed");
      }
    } finally {
      cleanupFixture(dir);
    }
  });
});
