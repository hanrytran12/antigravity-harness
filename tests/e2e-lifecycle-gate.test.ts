import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { AntigravityRuntimeAdapter } from "../src/adapters/antigravity-adapter.js";
import { runCli } from "../src/cli/index.js";
import { assertLegalFeatureStatusTransition } from "../src/domain/transitions.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { runBoundedReviewCycle } from "../src/runtime/review-orchestrator.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { acquireWorkspaceLock, releaseWorkspaceLock } from "../src/shared/workspace-lock.js";
import {
  advanceToSubmitted,
  cleanupFixture,
  createE2eWorkspace,
  runBashInWorkspace,
  writeVerdictArtifacts
} from "./e2e-helper.js";
import { makeValidEvaluationRecord } from "./fixture-helper.js";

describe("E2E Quality Gate & Concurrency (S07-S12)", () => {
  it("S07: rejects missing evaluation report both in adapter output check and direct quality gate", async () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s07-" });
    try {
      const ctrl = new RuntimeController(dir);
      const sub = advanceToSubmitted(ctrl, "feat-a", { maxInfraRetries: 1 });
      // 1. Direct quality gate rejects record whose reportPath file is missing
      const recRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationRecordExclusive(
        dir,
        recRel,
        makeValidEvaluationRecord({
          featureId: "feat-a",
          runId: sub.runId,
          iteration: 1,
          snapshotHash: sub.snapshotHash ?? "",
          reportPath: "evaluations/evaluation-report-feat-a-iter-1.md"
        })
      );
      assert.throws(() => ctrl.applyQualityGate(recRel), (e) => isHarnessError(e) && e.code === "ERR_QUALITY_GATE_FAILED");
      fs.unlinkSync(path.join(dir, recRel));

      // 2. Adapter detects silent Checker producing no output and escalates when infra retries exhaust
      const silentAdapter = new AntigravityRuntimeAdapter(dir, {
        executor: async () => ({ ok: true, invocationId: "silent-1" })
      });
      const cycle = await runBoundedReviewCycle(dir, silentAdapter);
      assert.equal(cycle.status, "escalated");
      assert.equal(cycle.attempts, 2);
      assert.equal(cycle.lastInvocation.status, "missing_output");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S08: rejects malformed evaluation JSON and schema-invalid records without authorizing PASS", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s08-" });
    try {
      const ctrl = new RuntimeController(dir);
      advanceToSubmitted(ctrl, "feat-a");
      const badJsonRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      fs.writeFileSync(path.join(dir, badJsonRel), "{ broken json", "utf8");
      assert.throws(() => ctrl.applyQualityGate(badJsonRel), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");

      fs.writeFileSync(path.join(dir, badJsonRel), JSON.stringify({ verdict: "PASS" }), "utf8");
      assert.throws(() => ctrl.applyQualityGate(badJsonRel), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.status, "pending-review");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S09: rejects fabricated verifiedBy metadata and maker-authored evaluation records", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s09-", withFullHarness: true });
    try {
      // 1. Maker-authored evaluation record rejected by quality gate
      const ctrl = new RuntimeController(dir);
      const sub = advanceToSubmitted(ctrl, "feat-a");
      const { recordPath } = writeVerdictArtifacts(dir, {
        featureId: "feat-a",
        runId: sub.runId,
        iteration: 1,
        snapshotHash: sub.snapshotHash ?? "",
        verdict: "PASS",
        evaluatedBy: "maker"
      });
      assert.throws(() => ctrl.applyQualityGate(recordPath), (e) => isHarnessError(e) && e.code === "ERR_SELF_APPROVAL_FORBIDDEN");

      // 2. Manual verifiedBy="evaluator" + status="pass" without evidence file fails verify() and audit-harness.sh
      const cat = loadFeatureCatalog(dir);
      const featB = cat.features.find((f) => f.id === "feat-b")!;
      featB.status = "pass";
      featB.verifiedBy = "evaluator";
      featB.evidencePath = null;
      saveFeatureCatalog(dir, cat);
      assert.equal(ctrl.verify().valid, false);
      assert.equal(runCli(["verify", "--root", dir, "--json"]).exitCode, 1);
      assert.notEqual(runBashInWorkspace(dir, ["tools/audit-harness.sh", "."]).status, 0);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S10: rejects stale evaluation approval after reviewed source files are modified", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s10-" });
    try {
      const ctrl = new RuntimeController(dir);
      const sub = advanceToSubmitted(ctrl, "feat-a");
      const { recordPath } = writeVerdictArtifacts(dir, {
        featureId: "feat-a",
        runId: sub.runId,
        iteration: 1,
        snapshotHash: sub.snapshotHash ?? "",
        verdict: "PASS"
      });
      // Mutate source AFTER submit -> bound snapshot is now stale
      fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const version = \"tampered\";\n", "utf8");
      assert.throws(() => ctrl.applyQualityGate(recordPath), (e) => isHarnessError(e) && e.code === "ERR_SNAPSHOT_STALE");
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.status, "pending-review");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S11: blocks illegal feature status transitions (pending->pass) and Maker protected phase jumps", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s11-" });
    try {
      assert.throws(
        () => assertLegalFeatureStatusTransition("pending", "pass", "maker"),
        (e) => isHarnessError(e) && e.code === "ERR_DIRECT_PASS_FORBIDDEN"
      );
      const ctrl = new RuntimeController(dir);
      ctrl.startFeature("feat-a");
      ctrl.transitionPhase("implementing");
      assert.throws(() => ctrl.transitionPhase("completed", { actor: "maker" }), (e) => isHarnessError(e) && e.code === "ERR_ILLEGAL_TRANSITION");
      assert.throws(() => ctrl.transitionPhase("awaiting_review", { actor: "maker" }), (e) => isHarnessError(e) && e.code === "ERR_ILLEGAL_TRANSITION");
      assert.throws(() => ctrl.transitionPhase("under_review", { actor: "maker" }), (e) => isHarnessError(e) && e.code === "ERR_ILLEGAL_TRANSITION");
      assert.equal(runCli(["transition", "completed", "--root", dir, "--json"]).exitCode, 1);
      assert.equal(loadRuntimeState(dir).activeRun?.phase, "implementing");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("S12: rejects concurrent feature execution and live workspace lock contention", () => {
    const dir = createE2eWorkspace({ prefix: "e2e-s12-" });
    try {
      const ctrl = new RuntimeController(dir);
      ctrl.startFeature("feat-a");
      // Second feature rejected while feat-a is active (even if dependencies were satisfied)
      const cat = loadFeatureCatalog(dir);
      cat.features.find((f) => f.id === "feat-b")!.dependencies = [];
      saveFeatureCatalog(dir, cat);
      assert.throws(() => ctrl.startFeature("feat-b"), (e) => isHarnessError(e) && e.code === "ERR_CONCURRENT_FEATURE");

      // Active lock held by another process blocks concurrent state mutation
      const acquired = acquireWorkspaceLock(dir, { featureId: "feat-a", runId: "other-run" });
      try {
        assert.throws(() => ctrl.transitionPhase("implementing"), (e) => isHarnessError(e) && e.code === "ERR_LOCK_HELD");
      } finally {
        releaseWorkspaceLock(dir, acquired.lock.lockId);
      }
      // Also verify report overwrite protection (immutable evaluation artifacts)
      writeEvaluationReportExclusive(dir, "evaluations/evaluation-report-feat-a-iter-1.md", "# Iter 1\n");
      assert.throws(
        () => writeEvaluationReportExclusive(dir, "evaluations/evaluation-report-feat-a-iter-1.md", "# Overwrite\n"),
        (e) => isHarnessError(e) && e.code === "ERR_QUALITY_GATE_FAILED"
      );
    } finally {
      cleanupFixture(dir);
    }
  });
});
