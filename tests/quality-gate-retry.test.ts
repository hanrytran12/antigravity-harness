import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog } from "../src/runtime/state-store.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

describe("QualityGateMultiIterationRetry", () => {
  it("advances iteration 1 FAIL -> retrying -> iteration 2 PASS cleanly without identity or wx collisions", () => {
    const dir = createFixtureRepo("harness-qg-retry-");
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "mod.ts"), "export const v = 1;\n", "utf8");
      const ctrl = new RuntimeController(dir);

      const started = ctrl.startFeature("feat-a", 3);
      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      const sub1 = ctrl.submitForReview();
      assert.equal(sub1.iteration, 1);
      assert.equal(sub1.iterationId, "feat-a-iter-1");

      const rep1 = "evaluations/evaluation-report-feat-a-iter-1.md";
      const rec1 = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationReportExclusive(dir, rep1, "# Iter 1 FAIL\n");
      writeEvaluationRecordExclusive(
        dir,
        rec1,
        makeValidEvaluationRecord({
          featureId: "feat-a",
          runId: started.runId,
          iteration: 1,
          snapshotHash: sub1.snapshotHash ?? "",
          reportPath: rep1,
          verdict: "FAIL",
          issues: { blocking: ["needs fix"], nonBlocking: [] }
        })
      );
      const gate1 = ctrl.applyQualityGate(rec1);
      assert.equal(gate1.outcome.authorized, false);
      assert.equal(gate1.finalPhase, "retrying");
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.status, "failed");

      // Iteration 2: fix code, re-submit, PASS
      const impl2 = ctrl.transitionPhase("implementing", { reason: "address iter 1 feedback" });
      assert.equal(impl2.iteration, 2);
      assert.equal(impl2.iterationId, "feat-a-iter-2");
      fs.writeFileSync(path.join(dir, "src", "mod.ts"), "export const v = 2;\n", "utf8");
      ctrl.transitionPhase("self_verifying");
      const sub2 = ctrl.submitForReview();
      assert.equal(sub2.iteration, 2);
      assert.equal(sub2.iterationId, "feat-a-iter-2");
      assert.notEqual(sub2.snapshotHash, sub1.snapshotHash);

      const rep2 = "evaluations/evaluation-report-feat-a-iter-2.md";
      const rec2 = "evaluations/evaluation-record-feat-a-iter-2.json";
      writeEvaluationReportExclusive(dir, rep2, "# Iter 2 PASS\n");
      writeEvaluationRecordExclusive(
        dir,
        rec2,
        makeValidEvaluationRecord({
          featureId: "feat-a",
          runId: started.runId,
          iteration: 2,
          snapshotHash: sub2.snapshotHash ?? "",
          reportPath: rep2,
          verdict: "PASS"
        })
      );
      const gate2 = ctrl.applyQualityGate(rec2);
      assert.equal(gate2.outcome.authorized, true);
      assert.equal(gate2.finalPhase, "completed");
      const feat = loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a");
      assert.equal(feat?.status, "pass");
      assert.equal(feat?.loopIterations, 2);
      assert.equal(feat?.evidencePath, rep2);
      assert.equal(ctrl.verify().valid, true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("escalates to human when FAIL reaches maxIterations budget", () => {
    const dir = createFixtureRepo("harness-qg-esc-");
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "mod.ts"), "export const v = 1;\n", "utf8");
      const ctrl = new RuntimeController(dir);
      const started = ctrl.startFeature("feat-a", 2);

      for (let iter = 1; iter <= 2; iter += 1) {
        ctrl.transitionPhase("implementing");
        fs.writeFileSync(path.join(dir, "src", "mod.ts"), `export const v = ${iter};\n`, "utf8");
        ctrl.transitionPhase("self_verifying");
        const sub = ctrl.submitForReview();
        assert.equal(sub.iteration, iter);
        const rep = `evaluations/evaluation-report-feat-a-iter-${iter}.md`;
        const rec = `evaluations/evaluation-record-feat-a-iter-${iter}.json`;
        writeEvaluationReportExclusive(dir, rep, `# Iter ${iter} FAIL\n`);
        writeEvaluationRecordExclusive(
          dir,
          rec,
          makeValidEvaluationRecord({
            featureId: "feat-a",
            runId: started.runId,
            iteration: iter,
            snapshotHash: sub.snapshotHash ?? "",
            reportPath: rep,
            verdict: "FAIL",
            issues: { blocking: ["still broken"], nonBlocking: [] }
          })
        );
        const gate = ctrl.applyQualityGate(rec);
        assert.equal(gate.finalPhase, iter < 2 ? "retrying" : "escalated");
      }
      assert.equal(ctrl.status().activeRun?.phase, "escalated");
    } finally {
      cleanupFixture(dir);
    }
  });
});
