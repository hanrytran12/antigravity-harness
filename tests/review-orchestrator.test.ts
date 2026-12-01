import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { AntigravityRuntimeAdapter } from "../src/adapters/antigravity-adapter.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { runBoundedReviewCycle } from "../src/runtime/review-orchestrator.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadRuntimeState } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

function submitRun(dir: string, maxInfraRetries = 2) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const ok = 1;\n", "utf8");
  const ctrl = new RuntimeController(dir);
  ctrl.startFeature("feat-a", { maxIterations: 3, maxSelfVerifyRetries: 3, maxInfraRetries });
  ctrl.transitionPhase("implementing");
  ctrl.transitionPhase("self_verifying");
  return ctrl.submitForReview();
}

describe("BoundedReviewOrchestrator", () => {
  it("recovers from transient timeout and missing_output and passes with checkpoints persisted", async () => {
    const dir = createFixtureRepo("harness-orch-ok-");
    try {
      const sub = submitRun(dir, 2);
      let calls = 0;
      const adapter = new AntigravityRuntimeAdapter(dir, {
        executor: async ({ repoRoot, packet }) => {
          calls += 1;
          if (calls === 1) {
            return new Promise((resolve) => {
              const t = setTimeout(() => resolve({ ok: true, invocationId: "late" }), 300);
              t.unref();
            });
          }
          if (calls === 2) {
            return { ok: true, invocationId: "missing-files" }; // triggers missing_output
          }
          writeEvaluationReportExclusive(repoRoot, packet.expectedReportPath, "# PASS\n");
          writeEvaluationRecordExclusive(
            repoRoot,
            packet.expectedRecordPath,
            makeValidEvaluationRecord({
              featureId: packet.featureId,
              runId: sub.runId,
              iteration: packet.iteration,
              snapshotHash: packet.snapshotHash,
              reportPath: packet.expectedReportPath
            })
          );
          return { ok: true, invocationId: "inv-3" };
        }
      });

      const res = await runBoundedReviewCycle(dir, adapter, { timeoutMs: 25 });
      assert.equal(res.status, "passed");
      assert.equal(res.attempts, 3); // 1 initial + 2 infra retries
      assert.equal(res.gateResult?.featureStatus, "pass");
      assert.equal(loadRuntimeState(dir).completedRuns.length, 1);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("handles FAIL verdict -> failed_retrying and recovers from invocation_failed (ok: false)", async () => {
    const dir = createFixtureRepo("harness-orch-fail-");
    try {
      const sub = submitRun(dir, 1);
      let calls = 0;
      const adapter = new AntigravityRuntimeAdapter(dir, {
        executor: async ({ repoRoot, packet }) => {
          calls += 1;
          if (calls === 1) {
            return { ok: false, invocationId: null, errorMessage: "transient subagent error" };
          }
          writeEvaluationReportExclusive(repoRoot, packet.expectedReportPath, "# FAIL\n");
          writeEvaluationRecordExclusive(
            repoRoot,
            packet.expectedRecordPath,
            makeValidEvaluationRecord({
              featureId: packet.featureId,
              runId: sub.runId,
              iteration: packet.iteration,
              snapshotHash: packet.snapshotHash,
              reportPath: packet.expectedReportPath,
              verdict: "FAIL",
              issues: { blocking: ["needs work"], nonBlocking: [] }
            })
          );
          return { ok: true, invocationId: "inv-fail" };
        }
      });

      const res = await runBoundedReviewCycle(dir, adapter);
      assert.equal(res.status, "failed_retrying");
      assert.equal(res.attempts, 2);
      assert.equal(res.gateResult?.finalPhase, "retrying");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("escalates cleanly when timeouts exhaust maxInfraRetries and blocks subsequent runs", async () => {
    const dir = createFixtureRepo("harness-orch-esc-");
    try {
      submitRun(dir, 1); // 1 retry => 2 total attempts
      const adapter = new AntigravityRuntimeAdapter(dir, {
        executor: async () =>
          new Promise((resolve) => {
            const t = setTimeout(() => resolve({ ok: true, invocationId: "late" }), 300);
            t.unref();
          })
      });

      const res = await runBoundedReviewCycle(dir, adapter, { timeoutMs: 20 });
      assert.equal(res.status, "escalated");
      assert.equal(res.attempts, 2);
      const active = loadRuntimeState(dir).activeRun;
      assert.equal(active?.phase, "escalated");
      assert.equal(active?.retryBudgets.infraAttempts, 2);
      assert.equal(active?.retryHistory?.[0]?.category, "infrastructure");
      assert.ok((active?.checkpoints?.length ?? 0) >= 5); // pre_submit + 2*(pre_checker+post_checker)

      await assert.rejects(
        () => runBoundedReviewCycle(dir, adapter, { timeoutMs: 20 }),
        (err) => isHarnessError(err) && err.code === "ERR_RETRY_BUDGET_EXHAUSTED"
      );
    } finally {
      cleanupFixture(dir);
    }
  });

  it("returns fallback_required cleanly without exhausting retries when adapter has no executor", async () => {
    const dir = createFixtureRepo("harness-orch-fb-");
    try {
      submitRun(dir);
      const adapter = new AntigravityRuntimeAdapter(dir, { env: {} });
      const res = await runBoundedReviewCycle(dir, adapter);
      assert.equal(res.status, "fallback_required");
      assert.equal(res.attempts, 1);
      assert.equal(loadRuntimeState(dir).activeRun?.phase, "awaiting_review");
      assert.equal(loadRuntimeState(dir).activeRun?.retryBudgets.infraAttempts, 0);
    } finally {
      cleanupFixture(dir);
    }
  });
});
