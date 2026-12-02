import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { AntigravityRuntimeAdapter } from "../src/adapters/antigravity-adapter.js";
import { runCli } from "../src/cli/index.js";
import { getContextManifestPath } from "../src/runtime/context-planner.js";
import { RecoveryCoordinator } from "../src/runtime/recovery-coordinator.js";
import { runBoundedReviewCycle } from "../src/runtime/review-orchestrator.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog } from "../src/runtime/state-store.js";
import { writeJsonAtomicSync } from "../src/shared/atomic-fs.js";
import { isHarnessError } from "../src/shared/errors.js";
import { getLockPath } from "../src/shared/lock-inspector.js";
import {
  advanceToSubmitted,
  cleanupFixture,
  createE2eWorkspace,
  createMockCheckerExecutor,
  writeVerdictArtifacts
} from "./e2e-helper.js";

describe("E2E Recovery & Resilience (S13-S16)", () => {
  it("S13: preserves canonical state on interrupted atomic writes and recovers expired/corrupt locks safely", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s13-" });
    try {
      const ctrl = new RuntimeController(dir);
      const run = ctrl.startFeature("feat-a");
      const before = fs.readFileSync(path.join(dir, ".harness", "runtime-state.json"), "utf8");

      // Simulate atomic rename failure by targeting an existing directory; temp file must be cleaned up
      const dirTarget = path.join(dir, ".harness", "blocked-target");
      fs.mkdirSync(dirTarget, { recursive: true });
      assert.throws(() => writeJsonAtomicSync(dirTarget, { broken: true }));
      const leftTmp = fs.readdirSync(path.join(dir, ".harness")).filter((n) => n.includes(".tmp-"));
      assert.deepEqual(leftTmp, []);
      assert.equal(fs.readFileSync(path.join(dir, ".harness", "runtime-state.json"), "utf8"), before);

      // Corrupt 0-byte lock respected within grace window, recovered after grace window
      const lockPath = getLockPath(dir);
      fs.writeFileSync(lockPath, "", "utf8");
      const now = Date.now();
      const ctrlFresh = new RuntimeController(dir, { now: () => now, lockOptions: { corruptGraceMs: 5_000 } });
      assert.throws(() => ctrlFresh.transitionPhase("implementing"), (e) => isHarnessError(e) && e.code === "ERR_LOCK_HELD");
      const oldTime = new Date(now - 10_000);
      fs.utimesSync(lockPath, oldTime, oldTime);
      const moved = new RuntimeController(dir, { now: () => now, lockOptions: { corruptGraceMs: 2_000 } }).transitionPhase("implementing");
      assert.equal(moved.runId, run.runId);
      assert.equal(moved.phase, "implementing");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S14: recovers crash before Checker invocation without discarding uncommitted user files", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s14-" });
    try {
      const ctrl = new RuntimeController(dir);
      ctrl.startFeature("feat-a");
      ctrl.transitionPhase("implementing");
      const wipPath = path.join(dir, "src", "uncommitted-user.ts");
      const wipContent = "export const userWork = \"must never be discarded\";\n";
      fs.writeFileSync(wipPath, wipContent, "utf8");
      ctrl.transitionPhase("self_verifying");
      ctrl.submitForReview();

      // Simulate crash before Checker runs: leave dead-PID lockfile behind
      fs.writeFileSync(
        getLockPath(dir),
        JSON.stringify({
          lockId: "lk-dead", pid: 999999, hostname: "test", featureId: "feat-a", runId: "r1",
          acquiredAt: "2026-12-01T00:00:00.000Z", heartbeatAt: "2026-12-01T00:00:00.000Z", ttlMs: 60_000
        }),
        "utf8"
      );
      const rec = new RecoveryCoordinator(dir, { lockOptions: { pidChecker: () => false } }).recoverAndResume();
      assert.equal(rec.recoveredStaleLock, true);
      assert.equal(rec.action, "invoke_checker");
      assert.equal(fs.readFileSync(wipPath, "utf8"), wipContent);

      const adapter = new AntigravityRuntimeAdapter(dir, { executor: createMockCheckerExecutor(dir, () => "PASS") });
      const cycle = await runBoundedReviewCycle(dir, adapter);
      assert.equal(cycle.status, "passed");
      assert.equal(fs.readFileSync(wipPath, "utf8"), wipContent);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S15: reconciles crash after Checker completion (pending verdict and torn PASS write) without duplicate verdicts", () => {
    const dirPending = createE2eWorkspace({ prefix: "e2e-s15a-" });
    const dirTorn = createE2eWorkspace({ prefix: "e2e-s15b-" });
    try {
      // Case A: Checker wrote valid PASS artifacts then crashed before gate ran
      const ctrlA = new RuntimeController(dirPending);
      const subA = advanceToSubmitted(ctrlA, "feat-a");
      writeVerdictArtifacts(dirPending, {
        featureId: "feat-a", runId: subA.runId, iteration: 1, snapshotHash: subA.snapshotHash ?? "", verdict: "PASS"
      });
      const recA = new RecoveryCoordinator(dirPending).recoverAndResume();
      assert.equal(recA.action, "applied_pending_verdict");
      assert.equal(loadFeatureCatalog(dirPending).features.find((f) => f.id === "feat-a")?.status, "pass");
      assert.equal(loadRuntimeState(dirPending).activeRun, null);
      assert.equal(new RecoveryCoordinator(dirPending).recoverAndResume().action, "idle");

      // Case B: Torn PASS write (feature_list.json updated to pass, runtime-state.json still awaiting_review)
      const ctrlB = new RuntimeController(dirTorn);
      const subB = advanceToSubmitted(ctrlB, "feat-a");
      const { reportPath, recordPath } = writeVerdictArtifacts(dirTorn, {
        featureId: "feat-a", runId: subB.runId, iteration: 1, snapshotHash: subB.snapshotHash ?? "", verdict: "PASS"
      });
      const cat = loadFeatureCatalog(dirTorn);
      const feat = cat.features.find((f) => f.id === "feat-a")!;
      feat.status = "pass";
      feat.verifiedBy = "evaluator";
      feat.verifiedAt = "2026-12-02T00:00:00.000Z";
      feat.evidencePath = reportPath;
      feat.evaluationRecordPath = recordPath;
      saveFeatureCatalog(dirTorn, cat);
      const recB = new RecoveryCoordinator(dirTorn).recoverAndResume();
      assert.equal(recB.action, "applied_pending_verdict");
      assert.equal(loadRuntimeState(dirTorn).activeRun, null);
      assert.equal(ctrlB.verify().valid, true);
    } finally {
      cleanupFixture(dirPending);
      cleanupFixture(dirTorn);
    }
  });

  it("S16: resumes cleanly after interruption, preserves context manifest, and stays fail-closed on invalid artifacts", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s16-" });
    try {
      const ctrl = new RuntimeController(dir, { lockOptions: { pidChecker: () => false } });
      ctrl.startFeature("feat-a");
      ctrl.transitionPhase("implementing");
      assert.ok(fs.existsSync(getContextManifestPath(dir)));
      fs.writeFileSync(
        getLockPath(dir),
        JSON.stringify({
          lockId: "lk-stale", pid: 999999, hostname: "test", featureId: "feat-a", runId: "r1",
          acquiredAt: "2026-12-01T00:00:00.000Z", heartbeatAt: "2026-12-01T00:00:00.000Z", ttlMs: 1_000
        }),
        "utf8"
      );
      const resumed = ctrl.resume();
      assert.equal(resumed.resumed, true);
      assert.equal(resumed.recoveredStaleLock, true);
      assert.equal(resumed.activeRun?.phase, "implementing");

      // Submit and corrupt record -> first & repeat recover MUST both fail closed (artifact_invalid, CLI exit 1)
      ctrl.transitionPhase("self_verifying");
      ctrl.submitForReview();
      fs.writeFileSync(path.join(dir, "evaluations", "evaluation-record-feat-a-iter-1.json"), "{corrupt", "utf8");
      const firstRec = new RecoveryCoordinator(dir).recoverAndResume();
      assert.equal(firstRec.action, "artifact_invalid");
      assert.equal(loadRuntimeState(dir).activeRun?.phase, "recovering");
      assert.equal(runCli(["recover", "--root", dir, "--json"]).exitCode, 1);
      assert.throws(() => ctrl.transitionPhase("implementing", { actor: "maker" }), (e) => isHarnessError(e) && e.code === "ERR_SELF_APPROVAL_FORBIDDEN");
    } finally {
      cleanupFixture(dir);
    }
  });
});
