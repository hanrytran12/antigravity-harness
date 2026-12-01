import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import { applyQualityGateVerdict } from "../src/runtime/gate-applier.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RecoveryCoordinator } from "../src/runtime/recovery-coordinator.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState, saveRuntimeState } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { getLockPath } from "../src/shared/workspace-lock.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

function setupSubmitted(dir: string) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "user-work.ts"), "export const keepMe = true;\n", "utf8");
  const ctrl = new RuntimeController(dir);
  ctrl.startFeature("feat-a");
  ctrl.transitionPhase("implementing");
  ctrl.transitionPhase("self_verifying");
  const sub = ctrl.submitForReview();
  return { ctrl, sub };
}

describe("RuntimeRecoveryCoordinator", () => {
  it("persists pre_submit checkpoint, recovers stale lock and crash before Checker, and preserves user files", () => {
    const dir = createFixtureRepo("harness-rec-pre-");
    try {
      const { sub } = setupSubmitted(dir);
      assert.equal(sub.checkpoints?.some((c) => c.stage === "pre_submit"), true);
      fs.writeFileSync(
        getLockPath(dir),
        JSON.stringify({
          schemaVersion: "2.0.0",
          lockId: "stale-1",
          pid: 999999,
          hostname: "local",
          runId: sub.runId,
          featureId: "feat-a",
          acquiredAt: "2020-01-01T00:00:00.000Z",
          heartbeatAt: "2020-01-01T00:00:00.000Z",
          ttlMs: 1000
        }),
        "utf8"
      );
      const rep = new RecoveryCoordinator(dir, { lockOptions: { pidChecker: () => false } }).recoverAndResume();
      assert.equal(rep.action, "invoke_checker");
      assert.equal(rep.recoveredStaleLock, true);
      assert.equal(rep.expectedRecordPath, "evaluations/evaluation-record-feat-a-iter-1.json");
      assert.equal(fs.readFileSync(path.join(dir, "src", "user-work.ts"), "utf8"), "export const keepMe = true;\n");
      assert.equal(runCli(["recover", "--root", dir, "--json"]).exitCode, 0);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("idempotently applies pending PASS and FAIL verdicts without duplicate verdicts", () => {
    const dirPass = createFixtureRepo("harness-rec-pass-");
    const dirFail = createFixtureRepo("harness-rec-fail-");
    try {
      const { ctrl: ctrlP, sub: subP } = setupSubmitted(dirPass);
      const repRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      const recRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationReportExclusive(dirPass, repRel, "# PASS\n");
      writeEvaluationRecordExclusive(
        dirPass, recRel,
        makeValidEvaluationRecord({ featureId: "feat-a", runId: subP.runId, iteration: 1, snapshotHash: subP.snapshotHash ?? "", reportPath: repRel, verdict: "PASS" })
      );
      const recP = new RecoveryCoordinator(dirPass);
      const p1 = recP.recoverAndResume();
      assert.equal(p1.action, "applied_pending_verdict");
      assert.equal(p1.appliedGate?.featureStatus, "pass");
      assert.equal(loadRuntimeState(dirPass).completedRuns[0]?.postGateCheckpoint?.stage, "post_gate");
      assert.equal(recP.recoverAndResume().action, "idle");
      assert.equal(ctrlP.verify().valid, true);

      // Post-FAIL recovery + appliedVerdictKeys duplicate prevention
      const { sub: subF } = setupSubmitted(dirFail);
      writeEvaluationReportExclusive(dirFail, repRel, "# FAIL\n");
      writeEvaluationRecordExclusive(
        dirFail, recRel,
        makeValidEvaluationRecord({ featureId: "feat-a", runId: subF.runId, iteration: 1, snapshotHash: subF.snapshotHash ?? "", reportPath: repRel, verdict: "FAIL", issues: { blocking: ["bug"], nonBlocking: [] } })
      );
      const recF = new RecoveryCoordinator(dirFail);
      const f1 = recF.recoverAndResume();
      assert.equal(f1.action, "applied_pending_verdict");
      assert.equal(f1.appliedGate?.finalPhase, "retrying");
      assert.equal(f1.activeRun?.appliedVerdictKeys?.length, 1);
      const f2 = recF.recoverAndResume();
      assert.equal(f2.action, "start_next_iteration");
      assert.equal(f2.duplicateVerdictPrevented, true);
      // Re-applying exact same verdictKey directly is rejected
      const st = loadRuntimeState(dirFail);
      saveRuntimeState(dirFail, { ...st, activeRun: { ...st.activeRun!, phase: "awaiting_review" } });
      assert.equal(recF.recoverAndResume().duplicateVerdictPrevented, true);
      assert.throws(
        () => applyQualityGateVerdict(dirFail, recRel, new Date().toISOString()),
        (err) => isHarnessError(err) && err.code === "ERR_STATE_INCONSISTENT"
      );
    } finally {
      cleanupFixture(dirPass);
      cleanupFixture(dirFail);
    }
  });

  it("stays fail-closed across repeated recover calls on stale artifacts and blocks Maker exit from recovering", () => {
    const dir = createFixtureRepo("harness-rec-stale-");
    try {
      const { ctrl, sub } = setupSubmitted(dir);
      const repRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      const recRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationReportExclusive(dir, repRel, "# PASS\n");
      writeEvaluationRecordExclusive(
        dir, recRel,
        makeValidEvaluationRecord({ featureId: "feat-a", runId: sub.runId, iteration: 1, snapshotHash: sub.snapshotHash ?? "", reportPath: repRel })
      );
      fs.writeFileSync(path.join(dir, "src", "user-work.ts"), "export const keepMe = 'edited';\n", "utf8");

      const rec = new RecoveryCoordinator(dir);
      const r1 = rec.recoverAndResume();
      assert.equal(r1.action, "artifact_invalid");
      assert.equal(r1.errorCode, "ERR_SNAPSHOT_STALE");
      assert.equal(r1.activeRun?.phase, "recovering");
      assert.equal(r1.activeRun?.checkpoints?.some((c) => c.stage === "recovery"), true);
      // Repeat recover stays fail-closed (exitCode 1, artifact_invalid)
      const r2 = rec.recoverAndResume();
      assert.equal(r2.action, "artifact_invalid");
      assert.equal(r2.errorCode, "ERR_SNAPSHOT_STALE");
      assert.equal(runCli(["recover", "--root", dir, "--json"]).exitCode, 1);
      // Maker cannot escape recovering while pending-review
      assert.throws(
        () => ctrl.transitionPhase("implementing", { actor: "maker" }),
        (err) => isHarnessError(err) && err.code === "ERR_SELF_APPROVAL_FORBIDDEN"
      );
      assert.equal(fs.readFileSync(path.join(dir, "src", "user-work.ts"), "utf8"), "export const keepMe = 'edited';\n");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("validates and configures separate retry budgets and blocks retries after escalation", () => {
    const dir = createFixtureRepo("harness-rec-sv-");
    try {
      const ctrl = new RuntimeController(dir);
      const rec = new RecoveryCoordinator(dir);
      assert.throws(() => ctrl.startFeature("feat-a", 0), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");
      assert.throws(() => ctrl.startFeature("feat-a", { maxInfraRetries: -1 }), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");
      assert.equal(runCli(["start", "feat-a", "--max-iterations", "0", "--root", dir, "--json"]).exitCode, 1);

      const started = ctrl.startFeature("feat-a", { maxIterations: 2, maxSelfVerifyRetries: 2, maxInfraRetries: 1 });
      assert.deepEqual(started.retryBudgets, {
        maxIterations: 2, maxSelfVerifyRetries: 2, maxInfraRetries: 1, selfVerifyAttempts: 0, infraAttempts: 0
      });
      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      assert.equal(rec.recordSelfVerifyFailure("tsc err 1").escalated, false);
      ctrl.transitionPhase("self_verifying");
      const esc = rec.recordSelfVerifyFailure("tsc err 2");
      assert.equal(esc.escalated, true);
      assert.equal(esc.activeRun.phase, "escalated");
      assert.equal(esc.activeRun.retryHistory?.[0]?.category, "implementation");
      assert.throws(() => rec.recordSelfVerifyFailure("err 3"), (e) => isHarnessError(e) && e.code === "ERR_RETRY_BUDGET_EXHAUSTED");
      const cli = runCli(["recover", "--root", dir, "--json"]);
      assert.equal(cli.exitCode, 1);
      assert.equal((cli.payload as { data: { action: string } }).data.action, "await_human_escalation");
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.status, "pending");
    } finally {
      cleanupFixture(dir);
    }
  });
});
