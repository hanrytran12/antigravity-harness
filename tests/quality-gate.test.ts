import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord as makeValidRecord } from "./fixture-helper.js";

function submitFeature(dir: string, featureId: string) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const v = 1;\n", "utf8");
  const ctrl = new RuntimeController(dir);
  ctrl.startFeature(featureId);
  ctrl.transitionPhase("implementing");
  ctrl.transitionPhase("self_verifying");
  const submitted = ctrl.submitForReview();
  assert.ok(submitted.snapshotHash);
  return { ctrl, submitted };
}

describe("QualityGateEnforcement", () => {
  it("authorizes PASS via CLI and preserves existing records and reports against overwrite", () => {
    const dir = createFixtureRepo("harness-qg-pass-");
    try {
      const { ctrl, submitted } = submitFeature(dir, "feat-a");
      const reportRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      const recordRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationReportExclusive(dir, reportRel, "# PASS report\n");
      assert.throws(
        () => writeEvaluationReportExclusive(dir, reportRel, "# overwrite\n"),
        (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED"
      );
      const rec = makeValidRecord({
        featureId: "feat-a",
        runId: submitted.runId,
        iteration: 1,
        snapshotHash: submitted.snapshotHash ?? "",
        reportPath: reportRel
      });
      writeEvaluationRecordExclusive(dir, recordRel, rec);
      assert.throws(
        () => writeEvaluationRecordExclusive(dir, recordRel, rec),
        (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED"
      );

      assert.equal(runCli(["snapshot", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["gate", recordRel, "--root", dir, "--json"]).exitCode, 0);

      const feat = loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a");
      assert.equal(feat?.status, "pass");
      assert.equal(feat?.verifiedBy, "evaluator");
      assert.equal(feat?.evaluationRecordPath, recordRel);
      assert.equal(ctrl.status().activeRun, null);
      assert.equal(ctrl.verify().valid, true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("rejects vague evidence, rubric/blocking failures, automatic-fail, and missing/zero-mandatory/skipped/failing commands", () => {
    const dir = createFixtureRepo("harness-qg-reject-");
    try {
      const { ctrl, submitted } = submitFeature(dir, "feat-a");
      const reportRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      writeEvaluationReportExclusive(dir, reportRel, "# Report\n");
      const base = {
        featureId: "feat-a",
        runId: submitted.runId,
        iteration: 1,
        snapshotHash: submitted.snapshotHash ?? "",
        reportPath: reportRel
      };

      const badCases = [
        { name: "vague", patch: { evidenceQuality: "VAGUE" as const } },
        { name: "auto-fail", patch: { automaticFailReasons: ["Mandatory verification failure"] } },
        { name: "blocking", patch: { issues: { blocking: ["unresolved bug"], nonBlocking: [] } } },
        { name: "empty-cmds", patch: { commands: [] } },
        { name: "zero-mandatory", patch: { commands: [{ command: "echo opt", exitCode: 1, status: "FAIL" as const, mandatory: false, summary: "fail" }] } },
        { name: "skip-mandatory", patch: { commands: [{ command: "npm test", exitCode: 0, status: "SKIP" as const, mandatory: true, summary: "skipped" }] } },
        { name: "fail-mandatory", patch: { commands: [{ command: "npm test", exitCode: 1, status: "FAIL" as const, mandatory: true, summary: "failed" }] } },
        {
          name: "low-avg",
          patch: {
            rubricScores: {
              buildCompile: 3, harnessCompleteness: 3, documentationQuality: 3, stateManagement: 3,
              verificationMechanisms: 3, scopeControl: 3, sessionLifecycle: 3, makerCheckerLoop: 3, evidenceQuality: 4
            }
          }
        },
        {
          name: "low-min",
          patch: {
            rubricScores: {
              buildCompile: 2, harnessCompleteness: 5, documentationQuality: 5, stateManagement: 5,
              verificationMechanisms: 5, scopeControl: 5, sessionLifecycle: 5, makerCheckerLoop: 5, evidenceQuality: 5
            }
          }
        },
        {
          name: "low-ev",
          patch: {
            rubricScores: {
              buildCompile: 5, harnessCompleteness: 5, documentationQuality: 5, stateManagement: 5,
              verificationMechanisms: 5, scopeControl: 5, sessionLifecycle: 5, makerCheckerLoop: 5, evidenceQuality: 3
            }
          }
        }
      ];

      for (const c of badCases) {
        const rel = `evaluations/evaluation-record-${c.name}.json`;
        writeEvaluationRecordExclusive(dir, rel, makeValidRecord({ ...base, ...c.patch }));
        assert.throws(
          () => ctrl.applyQualityGate(rel),
          (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED",
          `must reject ${c.name}`
        );
      }
    } finally {
      cleanupFixture(dir);
    }
  });

  it("invalidates stale approval immediately when reviewed source files change post-submission", () => {
    const dir = createFixtureRepo("harness-qg-stale-");
    try {
      const { ctrl, submitted } = submitFeature(dir, "feat-a");
      const reportRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      const recordRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationReportExclusive(dir, reportRel, "# PASS report\n");
      writeEvaluationRecordExclusive(
        dir,
        recordRel,
        makeValidRecord({
          featureId: "feat-a",
          runId: submitted.runId,
          iteration: 1,
          snapshotHash: submitted.snapshotHash ?? "",
          reportPath: reportRel
        })
      );

      fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const v = 999;\n", "utf8");
      assert.throws(
        () => ctrl.applyQualityGate(recordRel),
        (err) => isHarnessError(err) && err.code === "ERR_SNAPSHOT_STALE"
      );
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.status, "pending-review");
    } finally {
      cleanupFixture(dir);
    }
  });
});
