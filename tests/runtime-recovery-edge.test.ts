import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RecoveryCoordinator } from "../src/runtime/recovery-coordinator.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog, saveRuntimeState } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

function setupSubmitted(dir: string) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const v = 1;\n", "utf8");
  const ctrl = new RuntimeController(dir);
  ctrl.startFeature("feat-a");
  ctrl.transitionPhase("implementing");
  ctrl.transitionPhase("self_verifying");
  const sub = ctrl.submitForReview();
  return { ctrl, sub };
}

describe("RuntimeRecoveryEdgeAndSecurity", () => {
  it("reconciles torn PASS, torn FAIL, and torn submit transactions without wedging or duplicating verdicts", () => {
    const dirPass = createFixtureRepo("harness-torn-pass-");
    const dirFail = createFixtureRepo("harness-torn-fail-");
    const dirSub = createFixtureRepo("harness-torn-sub-");
    try {
      // 1. Torn PASS: feature_list.json updated to pass, runtime-state.json still awaiting_review
      const { ctrl: ctrlP, sub: subP } = setupSubmitted(dirPass);
      const repRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      const recRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationReportExclusive(dirPass, repRel, "# PASS\n");
      writeEvaluationRecordExclusive(
        dirPass, recRel,
        makeValidEvaluationRecord({ featureId: "feat-a", runId: subP.runId, iteration: 1, snapshotHash: subP.snapshotHash ?? "", reportPath: repRel, verdict: "PASS" })
      );
      const catP = loadFeatureCatalog(dirPass);
      const fP = catP.features.find((f) => f.id === "feat-a")!;
      fP.status = "pass";
      fP.verifiedBy = "evaluator";
      fP.verifiedAt = "2026-12-01T14:00:00.000Z";
      fP.evidencePath = repRel;
      fP.evaluationRecordPath = recRel;
      saveFeatureCatalog(dirPass, catP);
      assert.equal(ctrlP.verify().valid, false); // detects torn activeRun on passed feature

      const recP = new RecoveryCoordinator(dirPass).recoverAndResume();
      assert.equal(recP.action, "applied_pending_verdict");
      assert.equal(recP.appliedGate?.featureStatus, "pass");
      assert.equal(loadRuntimeState(dirPass).activeRun, null);
      assert.equal(loadRuntimeState(dirPass).completedRuns.length, 1);
      assert.equal(ctrlP.verify().valid, true);

      // 2. Torn FAIL: feature_list.json updated to failed, runtime-state.json still awaiting_review
      const { ctrl: ctrlF, sub: subF } = setupSubmitted(dirFail);
      writeEvaluationReportExclusive(dirFail, repRel, "# FAIL\n");
      writeEvaluationRecordExclusive(
        dirFail, recRel,
        makeValidEvaluationRecord({ featureId: "feat-a", runId: subF.runId, iteration: 1, snapshotHash: subF.snapshotHash ?? "", reportPath: repRel, verdict: "FAIL", issues: { blocking: ["fix"], nonBlocking: [] } })
      );
      const catF = loadFeatureCatalog(dirFail);
      const fF = catF.features.find((f) => f.id === "feat-a")!;
      fF.status = "failed";
      fF.evidencePath = repRel;
      fF.evaluationRecordPath = recRel;
      saveFeatureCatalog(dirFail, catF);

      const recF = new RecoveryCoordinator(dirFail).recoverAndResume();
      assert.equal(recF.action, "applied_pending_verdict");
      assert.equal(recF.appliedGate?.finalPhase, "retrying");
      assert.equal(recF.activeRun?.appliedVerdictKeys?.length, 1);
      assert.equal(ctrlF.verify().valid, true);

      // 3. Torn submit: feature_list.json pending-review, runtime-state.json still checkpointed
      const ctrlS = new RuntimeController(dirSub);
      const started = ctrlS.startFeature("feat-a");
      ctrlS.transitionPhase("implementing");
      ctrlS.transitionPhase("self_verifying");
      ctrlS.transitionPhase("checkpointed");
      const catS = loadFeatureCatalog(dirSub);
      const fS = catS.features.find((f) => f.id === "feat-a")!;
      fS.status = "pending-review";
      fS.lastRunId = started.runId;
      fS.snapshotHash = "sha256:snap1";
      saveFeatureCatalog(dirSub, catS);
      assert.equal(ctrlS.verify().valid, false);

      const recS = new RecoveryCoordinator(dirSub).recoverAndResume();
      assert.equal(recS.action, "invoke_checker");
      assert.equal(recS.activeRun?.phase, "awaiting_review");
      assert.equal(recS.activeRun?.checkpoints?.some((c) => c.stage === "recovery"), true);
      assert.equal(ctrlS.verify().valid, true);
    } finally {
      cleanupFixture(dirPass);
      cleanupFixture(dirFail);
      cleanupFixture(dirSub);
    }
  });

  it("rejects evaluations/ symlink escape, dangling record symlink, and unsafe featureId in recover", () => {
    const dir = createFixtureRepo("harness-rec-sec-");
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "harness-outside-"));
    try {
      setupSubmitted(dir);
      // 1. Tampered traversal featureId -> fail closed with ERR_PATH_CONTAINMENT
      const origState = loadRuntimeState(dir);
      saveRuntimeState(dir, { ...origState, activeRun: { ...origState.activeRun!, featureId: "../escape" } });
      const travRes = new RecoveryCoordinator(dir).recoverAndResume();
      assert.equal(travRes.action, "artifact_invalid");
      assert.equal(travRes.errorCode, "ERR_PATH_CONTAINMENT");
      assert.equal(travRes.expectedRecordPath, null);

      // 2. Dangling symlink at expected record path -> fail closed with ERR_PATH_CONTAINMENT
      saveRuntimeState(dir, origState);
      const missingTarget = path.join(outside, "does-not-exist");
      fs.symlinkSync(
        missingTarget,
        path.join(dir, "evaluations", "evaluation-record-feat-a-iter-1.json"),
        process.platform === "win32" ? "junction" : "file"
      );
      const dangRes = new RecoveryCoordinator(dir).recoverAndResume();
      assert.equal(dangRes.action, "artifact_invalid");
      assert.equal(dangRes.errorCode, "ERR_PATH_CONTAINMENT");

      // 3. Replace evaluations/ with symlink to external dir -> fail closed with ERR_PATH_CONTAINMENT
      saveRuntimeState(dir, origState);
      fs.rmSync(path.join(dir, "evaluations"), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(dir, "evaluations"), process.platform === "win32" ? "junction" : "dir");
      const symRes = runCli(["recover", "--root", dir, "--json"]);
      assert.equal(symRes.exitCode, 1);
      assert.equal((symRes.payload as { data: { errorCode: string } }).data.errorCode, "ERR_PATH_CONTAINMENT");
    } finally {
      cleanupFixture(dir);
      cleanupFixture(outside);
    }
  });

  it("rejects corrupt retryBudgets or non-array optional fields in runtime-state.json with ERR_SCHEMA_INVALID", () => {
    const dir = createFixtureRepo("harness-rec-schema-");
    try {
      setupSubmitted(dir);
      const statePath = path.join(dir, ".harness", "runtime-state.json");
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      const active = raw.activeRun as Record<string, unknown>;
      active.checkpoints = "not-an-array";
      fs.writeFileSync(statePath, JSON.stringify(raw, null, 2), "utf8");
      assert.throws(() => loadRuntimeState(dir), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");

      active.checkpoints = [];
      active.retryBudgets = { maxIterations: 0, maxSelfVerifyRetries: 3, maxInfraRetries: 2, selfVerifyAttempts: 0, infraAttempts: 0 };
      fs.writeFileSync(statePath, JSON.stringify(raw, null, 2), "utf8");
      assert.throws(() => loadRuntimeState(dir), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");
    } finally {
      cleanupFixture(dir);
    }
  });
});
