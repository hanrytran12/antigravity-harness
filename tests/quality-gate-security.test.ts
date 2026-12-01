import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { evaluateQualityGate, writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, saveFeatureCatalog } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { resolveContainedEvaluationFile } from "../src/shared/path-guard.js";
import { computeSourceSnapshot } from "../src/shared/snapshot-hash.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

describe("QualityGateSecurityAndContainment", () => {
  it("rejects path traversal, whitespace/NUL paths, symlink escapes on read/write, and evaluations/ root symlinks", () => {
    const dir = createFixtureRepo("harness-qg-sec-");
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "harness-outside-"));
    try {
      fs.writeFileSync(path.join(dir, "secret.txt"), "outside\n", "utf8");
      fs.writeFileSync(path.join(dir, "evaluations", "empty.md"), "", "utf8");
      fs.writeFileSync(path.join(outside, "forged.md"), "# forged\n", "utf8");

      const badPaths = [
        "../secret.txt",
        "evaluations/../secret.txt",
        "secret.txt",
        "/etc/passwd",
        "C:/Windows/win.ini",
        "evaluations\\win.md",
        "evaluations/.",
        " evaluations/empty.md ",
        "evaluations/bad\0.md"
      ];
      for (const bad of badPaths) {
        assert.throws(
          () => resolveContainedEvaluationFile(dir, bad),
          (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT",
          `must reject ${bad}`
        );
      }
      assert.throws(
        () => resolveContainedEvaluationFile(dir, "evaluations/empty.md"),
        (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED"
      );

      // Subdir symlink escape on BOTH read and write
      const linkDir = path.join(dir, "evaluations", "escape-link");
      fs.symlinkSync(outside, linkDir, process.platform === "win32" ? "junction" : "dir");
      assert.throws(
        () => resolveContainedEvaluationFile(dir, "evaluations/escape-link/forged.md"),
        (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT"
      );
      assert.throws(
        () => writeEvaluationReportExclusive(dir, "evaluations/escape-link/evil.md", "# evil\n"),
        (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT"
      );
      assert.equal(fs.existsSync(path.join(outside, "evil.md")), false);

      // evaluations/ root itself replaced with escaping symlink/junction
      const dirRootLink = createFixtureRepo("harness-qg-rootlink-");
      try {
        fs.rmSync(path.join(dirRootLink, "evaluations"), { recursive: true, force: true });
        fs.symlinkSync(outside, path.join(dirRootLink, "evaluations"), process.platform === "win32" ? "junction" : "dir");
        assert.throws(
          () => resolveContainedEvaluationFile(dirRootLink, "evaluations/forged.md"),
          (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT"
        );
      } finally {
        cleanupFixture(dirRootLink);
      }
    } finally {
      cleanupFixture(dir);
      cleanupFixture(outside);
    }
  });

  it("prevents snapshot hash framing collisions, hashes nested src/build/, and rejects explicitFiles traversal", () => {
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "harness-snap-a-"));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "harness-snap-b-"));
    try {
      fs.writeFileSync(path.join(dirA, "a.txt"), "x\0FILE:b.txt\0y", "utf8");
      fs.writeFileSync(path.join(dirB, "a.txt"), "x", "utf8");
      fs.writeFileSync(path.join(dirB, "b.txt"), "y", "utf8");
      assert.notEqual(computeSourceSnapshot(dirA).snapshotHash, computeSourceSnapshot(dirB).snapshotHash);

      fs.mkdirSync(path.join(dirA, "src", "build"), { recursive: true });
      fs.writeFileSync(path.join(dirA, "src", "build", "helper.ts"), "export const h = 1;\n", "utf8");
      const snap1 = computeSourceSnapshot(dirA);
      assert.equal(snap1.files.includes("src/build/helper.ts"), true);
      fs.writeFileSync(path.join(dirA, "src", "build", "helper.ts"), "export const h = 2;\n", "utf8");
      assert.notEqual(snap1.snapshotHash, computeSourceSnapshot(dirA).snapshotHash);

      assert.throws(
        () => computeSourceSnapshot(dirA, ["../outside.txt"]),
        (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT"
      );
    } finally {
      cleanupFixture(dirA);
      cleanupFixture(dirB);
    }
  });

  it("rejects maker evaluatedBy, featureId/runId/iteration mismatches, malformed JSON, missing report, and verify() bypasses", () => {
    const dir = createFixtureRepo("harness-qg-fab-");
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "x.ts"), "export const x = 1;\n", "utf8");
      const snap = computeSourceSnapshot(dir).snapshotHash;
      const reportRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      const otherReportRel = "evaluations/evaluation-report-other.md";
      writeEvaluationReportExclusive(dir, reportRel, "# Report\n");
      writeEvaluationReportExclusive(dir, otherReportRel, "# Other\n");
      const ctx = { featureId: "feat-a", runId: "run-1", iteration: 1, iterationId: "feat-a-iter-1", expectedSnapshotHash: snap };

      // Malformed JSON and missing report file
      fs.writeFileSync(path.join(dir, "evaluations", "bad.json"), "{broken", "utf8");
      assert.throws(() => evaluateQualityGate(dir, "evaluations/bad.json", ctx), (err) => isHarnessError(err) && err.code === "ERR_SCHEMA_INVALID");
      assert.throws(() => evaluateQualityGate(dir, "evaluations/nonexistent.json", ctx), (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED");

      const recBase = { featureId: "feat-a", runId: "run-1", iteration: 1, snapshotHash: snap, reportPath: reportRel };
      const selfRec = "evaluations/evaluation-record-self.json";
      writeEvaluationRecordExclusive(dir, selfRec, makeValidEvaluationRecord({ ...recBase, evaluatedBy: "maker" }));
      assert.throws(() => evaluateQualityGate(dir, selfRec, ctx), (err) => isHarnessError(err) && err.code === "ERR_SELF_APPROVAL_FORBIDDEN");

      const badFeatRec = "evaluations/evaluation-record-badfeat.json";
      writeEvaluationRecordExclusive(dir, badFeatRec, makeValidEvaluationRecord({ ...recBase, featureId: "feat-b" }));
      assert.throws(() => evaluateQualityGate(dir, badFeatRec, ctx), (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED");

      const badRunRec = "evaluations/evaluation-record-badrun.json";
      writeEvaluationRecordExclusive(dir, badRunRec, makeValidEvaluationRecord({ ...recBase, runId: "run-other" }));
      assert.throws(() => evaluateQualityGate(dir, badRunRec, ctx), (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED");

      const badIterRec = "evaluations/evaluation-record-baditer.json";
      writeEvaluationRecordExclusive(dir, badIterRec, makeValidEvaluationRecord({ ...recBase, iteration: 2 }));
      assert.throws(() => evaluateQualityGate(dir, badIterRec, ctx), (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED");

      const missingReportRec = "evaluations/evaluation-record-missing-report.json";
      writeEvaluationRecordExclusive(dir, missingReportRec, makeValidEvaluationRecord({ ...recBase, reportPath: "evaluations/missing-report.md" }));
      assert.throws(() => evaluateQualityGate(dir, missingReportRec, ctx), (err) => isHarnessError(err) && err.code === "ERR_QUALITY_GATE_FAILED");

      // verify() must reject evidencePath !== record.reportPath AND v2 pass missing evaluationRecordPath
      const validRec = "evaluations/evaluation-record-valid.json";
      writeEvaluationRecordExclusive(dir, validRec, makeValidEvaluationRecord(recBase));
      const catalog = loadFeatureCatalog(dir);
      const featA = catalog.features.find((f) => f.id === "feat-a");
      assert.ok(featA);
      featA.status = "pass";
      featA.verifiedBy = "evaluator";
      featA.evidencePath = otherReportRel;
      featA.evaluationRecordPath = validRec;
      featA.lastRunId = "run-1";
      featA.loopIterations = 1;
      featA.snapshotHash = snap;
      saveFeatureCatalog(dir, catalog);
      assert.equal(new RuntimeController(dir).verify().valid, false);

      featA.evidencePath = reportRel;
      featA.evaluationRecordPath = null;
      saveFeatureCatalog(dir, catalog);
      assert.equal(new RuntimeController(dir).verify().valid, false);
    } finally {
      cleanupFixture(dir);
    }
  });
});
