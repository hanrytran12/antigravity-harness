import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import {
  appendRuntimeEvent,
  getActiveEventsDir,
  getArchivedEventsDir,
  listEventRuns,
  readRunEvents
} from "../src/runtime/event-logger.js";
import { buildObservabilitySummary, reconstructRunTimeline } from "../src/runtime/event-summary.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RecoveryCoordinator } from "../src/runtime/recovery-coordinator.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

describe("RuntimeObservabilityEdgeAndSecurity", () => {
  it("guards spread safety (timestamp:undefined), validates schema on write/read, and rejects empty requestedRunId", () => {
    const dir = createFixtureRepo("harness-obs-edge-");
    try {
      // Explicit timestamp: undefined MUST NOT drop timestamp or poison JSONL
      const written = appendRuntimeEvent(dir, {
        timestamp: undefined,
        runId: "run-safe1",
        featureId: "feat-a",
        iteration: 1,
        iterationId: "feat-a-iter-1",
        role: "runtime",
        phase: "planning",
        eventType: "run_started",
        outcome: "ok"
      });
      assert.ok(Number.isFinite(Date.parse(written.timestamp)));
      assert.equal(readRunEvents(dir, "run-safe1").length, 1);

      // Invalid iteration: 0 rejected BEFORE write
      assert.throws(
        () =>
          appendRuntimeEvent(dir, {
            runId: "run-safe1",
            featureId: "feat-a",
            iteration: 0,
            iterationId: "feat-a-iter-0",
            role: "runtime",
            phase: "planning",
            eventType: "run_started",
            outcome: "ok"
          }),
        (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID"
      );

      // Corrupt optional field (evidenceRef: 99999) rejected on read
      const badFile = path.join(getActiveEventsDir(dir), "run-badopt.jsonl");
      fs.writeFileSync(badFile, `${JSON.stringify({ ...written, runId: "badopt", evidenceRef: 99999 })}\n`, "utf8");
      assert.throws(() => readRunEvents(dir, "badopt"), (e) => isHarnessError(e) && e.code === "ERR_SCHEMA_INVALID");

      // Empty requestedRunId throws ERR_PATH_CONTAINMENT (never returns timeline: null silently)
      assert.throws(() => buildObservabilitySummary(dir, ""), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
      assert.equal(runCli(["events", "--run", "../escape", "--root", dir, "--json"]).exitCode, 1);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("records single escalation count on maxIterations FAIL and completed phase on torn PASS recovery", () => {
    const dirEsc = createFixtureRepo("harness-obs-esc-");
    const dirTorn = createFixtureRepo("harness-obs-torn-");
    try {
      // 1. maxIterations=1 FAIL -> escalationCount MUST be 1 (never double-counted as 2)
      fs.mkdirSync(path.join(dirEsc, "src"), { recursive: true });
      fs.writeFileSync(path.join(dirEsc, "src", "a.ts"), "export const a = 1;\n", "utf8");
      const ctrlE = new RuntimeController(dirEsc);
      const startedE = ctrlE.startFeature("feat-a", { maxIterations: 1 });
      ctrlE.transitionPhase("implementing");
      ctrlE.transitionPhase("self_verifying");
      const subE = ctrlE.submitForReview();
      const repRel = "evaluations/evaluation-report-feat-a-iter-1.md";
      const recRel = "evaluations/evaluation-record-feat-a-iter-1.json";
      writeEvaluationReportExclusive(dirEsc, repRel, "# FAIL\n");
      writeEvaluationRecordExclusive(
        dirEsc, recRel,
        makeValidEvaluationRecord({
          featureId: "feat-a", runId: subE.runId, iteration: 1,
          snapshotHash: subE.snapshotHash ?? "", reportPath: repRel,
          verdict: "FAIL", issues: { blocking: ["fail"], nonBlocking: [] }
        })
      );
      ctrlE.applyQualityGate(recRel);
      const tlE = reconstructRunTimeline(dirEsc, startedE.runId);
      assert.equal(tlE.escalationCount, 1);
      assert.equal(tlE.latestPhase, "escalated");

      // 2. Torn PASS recovery emits recovery_action + run_completed with latestPhase === "completed"
      fs.mkdirSync(path.join(dirTorn, "src"), { recursive: true });
      fs.writeFileSync(path.join(dirTorn, "src", "a.ts"), "export const a = 1;\n", "utf8");
      const ctrlT = new RuntimeController(dirTorn);
      const startedT = ctrlT.startFeature("feat-a");
      ctrlT.transitionPhase("implementing");
      ctrlT.transitionPhase("self_verifying");
      const subT = ctrlT.submitForReview();
      writeEvaluationReportExclusive(dirTorn, repRel, "# PASS\n");
      writeEvaluationRecordExclusive(
        dirTorn, recRel,
        makeValidEvaluationRecord({ featureId: "feat-a", runId: subT.runId, iteration: 1, snapshotHash: subT.snapshotHash ?? "", reportPath: repRel, verdict: "PASS" })
      );
      const cat = loadFeatureCatalog(dirTorn);
      const feat = cat.features.find((f) => f.id === "feat-a")!;
      feat.status = "pass";
      feat.verifiedBy = "evaluator";
      feat.verifiedAt = "2026-12-02T00:00:00.000Z";
      feat.evidencePath = repRel;
      feat.evaluationRecordPath = recRel;
      saveFeatureCatalog(dirTorn, cat);
      const rec = new RecoveryCoordinator(dirTorn).recoverAndResume();
      assert.equal(rec.action, "applied_pending_verdict");
      const tlT = reconstructRunTimeline(dirTorn, startedT.runId);
      assert.equal(tlT.recoveryCount, 1);
      assert.equal(tlT.latestPhase, "completed");
      assert.equal(tlT.finalOutcome, "ok");
    } finally {
      cleanupFixture(dirEsc);
      cleanupFixture(dirTorn);
    }
  });

  it("keeps startFeature atomic on symlinked .harness/events/ and rejects archive/dangling symlinks", () => {
    const dir = createFixtureRepo("harness-obs-sym-");
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "harness-obs-ext-"));
    try {
      fs.mkdirSync(path.join(dir, ".harness"), { recursive: true });
      fs.symlinkSync(outside, getActiveEventsDir(dir), process.platform === "win32" ? "junction" : "dir");
      const ctrl = new RuntimeController(dir);
      // startFeature MUST fail atomically with ZERO orphaned runtime-state or lastRunId
      assert.throws(() => ctrl.startFeature("feat-a"), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
      assert.equal(loadRuntimeState(dir).activeRun, null);
      assert.equal(loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a")?.lastRunId, undefined);

      // Replace events dir with real dir, symlink archive dir -> listEventRuns fails closed
      fs.rmSync(getActiveEventsDir(dir), { recursive: true, force: true });
      fs.mkdirSync(path.join(dir, ".harness", "archive"), { recursive: true });
      fs.symlinkSync(outside, getArchivedEventsDir(dir), process.platform === "win32" ? "junction" : "dir");
      assert.throws(() => listEventRuns(dir), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");

      // Dangling symlink at event file fails closed on readRunEvents
      fs.rmSync(getArchivedEventsDir(dir), { recursive: true, force: true });
      fs.mkdirSync(getActiveEventsDir(dir), { recursive: true });
      fs.symlinkSync(path.join(outside, "missing"), path.join(getActiveEventsDir(dir), "run-dangling.jsonl"), process.platform === "win32" ? "junction" : "file");
      assert.throws(() => readRunEvents(dir, "dangling"), (e) => isHarnessError(e) && e.code === "ERR_PATH_CONTAINMENT");
    } finally {
      cleanupFixture(dir);
      cleanupFixture(outside);
    }
  });
});
