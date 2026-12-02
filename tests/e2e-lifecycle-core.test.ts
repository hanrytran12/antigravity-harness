import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { AntigravityRuntimeAdapter } from "../src/adapters/antigravity-adapter.js";
import { runCli } from "../src/cli/index.js";
import { archiveCompletedRunEvents } from "../src/runtime/event-logger.js";
import { reconstructRunTimeline } from "../src/runtime/event-summary.js";
import { RecoveryCoordinator } from "../src/runtime/recovery-coordinator.js";
import { runBoundedReviewCycle } from "../src/runtime/review-orchestrator.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import {
  advanceToSubmitted,
  cleanupFixture,
  createE2eWorkspace,
  createMockCheckerExecutor
} from "./e2e-helper.js";

describe("E2E Lifecycle Core (S01-S06)", () => {
  it("S01: completes full feature lifecycle via CLI, mock Checker PASS, gate, verify, and event archival", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s01-" });
    try {
      assert.equal(runCli(["start", "feat-a", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["transition", "implementing", "--reason", "plan ok", "--root", dir, "--json"]).exitCode, 0);
      fs.writeFileSync(path.join(dir, "src", "feature-a.ts"), "export const featureA = true;\n", "utf8");
      assert.equal(runCli(["transition", "self_verifying", "--reason", "checks pass", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["submit", "--root", dir, "--json"]).exitCode, 0);
      const runId = loadRuntimeState(dir).activeRun!.runId;
      const adapter = new AntigravityRuntimeAdapter(dir, {
        executor: createMockCheckerExecutor(dir, () => "PASS")
      });
      const cycle = await runBoundedReviewCycle(dir, adapter);
      assert.equal(cycle.status, "passed");
      assert.equal(cycle.attempts, 1);
      assert.equal(loadRuntimeState(dir).activeRun, null);
      const feat = loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")!;
      assert.equal(feat.status, "pass");
      assert.equal(feat.verifiedBy, "evaluator");
      assert.equal(feat.loopIterations, 1);
      assert.equal(runCli(["verify", "--root", dir, "--json"]).exitCode, 0);
      const tl = reconstructRunTimeline(dir, runId);
      assert.equal(tl.latestPhase, "completed");
      assert.ok(tl.commandCount >= 2);
      assert.deepEqual(archiveCompletedRunEvents(dir, { runId }).archivedRunIds, [runId]);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S02: handles Maker self-verification failure with bounded recovery and exhaustion escalation", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s02-" });
    try {
      const ctrl = new RuntimeController(dir);
      const recovery = new RecoveryCoordinator(dir);
      ctrl.startFeature("feat-a", { maxSelfVerifyRetries: 2 });
      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      const first = recovery.recordSelfVerifyFailure("tsc failed: type error");
      assert.equal(first.escalated, false);
      assert.equal(first.activeRun.phase, "implementing");
      assert.equal(first.activeRun.retryBudgets.selfVerifyAttempts, 1);
      ctrl.transitionPhase("self_verifying");
      const second = recovery.recordSelfVerifyFailure("unit tests failed");
      assert.equal(second.escalated, true);
      assert.equal(second.activeRun.phase, "escalated");
      assert.throws(() => ctrl.transitionPhase("implementing", { actor: "maker" }), (e) => isHarnessError(e) && e.code === "ERR_ILLEGAL_TRANSITION");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S03: handles Checker FAIL followed by successful retry while preserving both immutable reports", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s03-" });
    try {
      const ctrl = new RuntimeController(dir);
      const sub1 = advanceToSubmitted(ctrl, "feat-a", { maxIterations: 3 });
      const adapter = new AntigravityRuntimeAdapter(dir, {
        executor: createMockCheckerExecutor(dir, (req) => (req.packet.iteration === 1 ? "FAIL" : "PASS"))
      });
      const r1 = await runBoundedReviewCycle(dir, adapter);
      assert.equal(r1.status, "failed_retrying");
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.status, "failed");
      assert.equal(loadRuntimeState(dir).activeRun?.phase, "retrying");

      ctrl.transitionPhase("implementing", { actor: "maker", reason: "fixing iter 1 blocking issue" });
      fs.writeFileSync(path.join(dir, "src", "fix.ts"), "export const fixed = true;\n", "utf8");
      ctrl.transitionPhase("self_verifying", { actor: "maker", reason: "re-verified" });
      ctrl.submitForReview();
      const r2 = await runBoundedReviewCycle(dir, adapter);
      assert.equal(r2.status, "passed");
      assert.ok(fs.existsSync(path.join(dir, "evaluations/evaluation-report-feat-a-iter-1.md")));
      assert.ok(fs.existsSync(path.join(dir, "evaluations/evaluation-report-feat-a-iter-2.md")));
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.loopIterations, 2);
      assert.equal(reconstructRunTimeline(dir, sub1.runId).iterationsObserved.length, 2);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S04: escalates and blocks Maker after maximum Maker-Checker iterations are exhausted", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s04-" });
    try {
      const ctrl = new RuntimeController(dir);
      advanceToSubmitted(ctrl, "feat-a", { maxIterations: 2 });
      const alwaysFail = new AntigravityRuntimeAdapter(dir, {
        executor: createMockCheckerExecutor(dir, () => "FAIL")
      });
      assert.equal((await runBoundedReviewCycle(dir, alwaysFail)).status, "failed_retrying");
      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      ctrl.submitForReview();
      const exhausted = await runBoundedReviewCycle(dir, alwaysFail);
      assert.equal(exhausted.status, "escalated");
      assert.equal(loadRuntimeState(dir).activeRun?.phase, "escalated");
      assert.throws(() => ctrl.transitionPhase("implementing", { actor: "maker" }), (e) => isHarnessError(e) && e.code === "ERR_ILLEGAL_TRANSITION");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S05: retries Checker invocation failures within infrastructure budget and escalates on exhaustion", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s05-" });
    try {
      const ctrl = new RuntimeController(dir);
      advanceToSubmitted(ctrl, "feat-a", { maxInfraRetries: 1 });
      let calls = 0;
      const failAdapter = new AntigravityRuntimeAdapter(dir, {
        executor: async () => {
          calls += 1;
          if (calls === 1) return { ok: false, invocationId: "inv-fail-1", errorMessage: "subagent RPC unavailable" };
          throw new Error("subagent crashed");
        }
      });
      const res = await runBoundedReviewCycle(dir, failAdapter);
      assert.equal(res.status, "escalated");
      assert.equal(res.attempts, 2);
      assert.equal(loadRuntimeState(dir).activeRun?.phase, "escalated");
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.status, "pending-review");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S06: aborts hung Checker on timeout, records infrastructure retry, and escalates when exhausted", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s06-" });
    try {
      const ctrl = new RuntimeController(dir);
      advanceToSubmitted(ctrl, "feat-a", { maxInfraRetries: 1 });
      let abortedCount = 0;
      const slowAdapter = new AntigravityRuntimeAdapter(dir, {
        defaultTimeoutMs: 40,
        executor: async (req) =>
          await new Promise((_resolve, reject) => {
            req.signal.addEventListener("abort", () => {
              abortedCount += 1;
              reject(new Error("aborted by timeout"));
            });
          })
      });
      const res = await runBoundedReviewCycle(dir, slowAdapter, { timeoutMs: 40 });
      assert.equal(res.status, "escalated");
      assert.equal(res.lastInvocation.status, "timeout");
      assert.equal(abortedCount, 2);
      assert.equal(loadRuntimeState(dir).activeRun?.phase, "escalated");
    } finally {
      cleanupFixture(dir);
    }
  });
});
