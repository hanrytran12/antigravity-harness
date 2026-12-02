import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { AntigravityRuntimeAdapter } from "../src/adapters/antigravity-adapter.js";
import { runCli } from "../src/cli/index.js";
import {
  archiveCompletedRunEvents,
  getActiveEventsDir,
  getArchivedEventsDir,
  listEventRuns,
  recordCommandExecution
} from "../src/runtime/event-logger.js";
import { buildObservabilitySummary, reconstructRunTimeline } from "../src/runtime/event-summary.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RecoveryCoordinator } from "../src/runtime/recovery-coordinator.js";
import { runBoundedReviewCycle } from "../src/runtime/review-orchestrator.js";
import { approveScopeExpansion } from "../src/runtime/scope-guard.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

describe("RuntimeObservabilityAndAuditTrail", () => {
  it("records full multi-iteration lifecycle with commands, monotonic clock, redaction, and accurate counts", async () => {
    const dir = createFixtureRepo("harness-obs-life-");
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const ok = 1;\n", "utf8");
      let tick = Date.parse("2026-12-02T00:00:00.000Z");
      const now = () => {
        tick += 1000;
        return tick;
      };
      const ctrl = new RuntimeController(dir, { now });
      const recovery = new RecoveryCoordinator(dir, { now });

      const started = ctrl.startFeature("feat-a");
      ctrl.transitionPhase("implementing", { reason: "using Bearer secretToken999999 and DB_PASSWORD=mySecretVal" });
      approveScopeExpansion(dir, ["src/extra.ts"], 'needed for {"api_key":"sk-1234567890abcdef123456"}', "human", { now });
      recordCommandExecution(dir, { command: "npm run check", exitCode: 0, durationMs: 42, output: "ok", now });
      ctrl.transitionPhase("self_verifying");
      recovery.recordSelfVerifyFailure("failed with GITHUB_TOKEN=ghp_1234567890abcdefghij1234567890");
      ctrl.transitionPhase("self_verifying");
      const sub1 = ctrl.submitForReview();

      // Iteration 1: 1 transient failure + 1 FAIL verdict -> retrying
      let calls = 0;
      const failAdapter = new AntigravityRuntimeAdapter(dir, {
        executor: async ({ repoRoot, packet }) => {
          calls += 1;
          if (calls === 1) return { ok: false, invocationId: null, errorMessage: "transient error" };
          writeEvaluationReportExclusive(repoRoot, packet.expectedReportPath, "# FAIL\n");
          writeEvaluationRecordExclusive(
            repoRoot,
            packet.expectedRecordPath,
            makeValidEvaluationRecord({
              featureId: packet.featureId,
              runId: sub1.runId,
              iteration: packet.iteration,
              snapshotHash: packet.snapshotHash,
              reportPath: packet.expectedReportPath,
              verdict: "FAIL",
              issues: { blocking: ["needs fix"], nonBlocking: [] }
            })
          );
          return { ok: true, invocationId: "inv-fail" };
        }
      });
      assert.equal((await runBoundedReviewCycle(dir, failAdapter, { now })).status, "failed_retrying");

      // Iteration 2: PASS verdict -> completed
      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      const sub2 = ctrl.submitForReview();
      const passAdapter = new AntigravityRuntimeAdapter(dir, {
        executor: async ({ repoRoot, packet }) => {
          writeEvaluationReportExclusive(repoRoot, packet.expectedReportPath, "# PASS\n");
          writeEvaluationRecordExclusive(
            repoRoot,
            packet.expectedRecordPath,
            makeValidEvaluationRecord({
              featureId: packet.featureId,
              runId: sub2.runId,
              iteration: packet.iteration,
              snapshotHash: packet.snapshotHash,
              reportPath: packet.expectedReportPath,
              verdict: "PASS"
            })
          );
          return { ok: true, invocationId: "inv-pass" };
        }
      });
      assert.equal((await runBoundedReviewCycle(dir, passAdapter, { now })).status, "passed");

      // Verify ZERO raw secrets on disk
      const rawJsonl = fs.readFileSync(path.join(getActiveEventsDir(dir), `run-${started.runId}.jsonl`), "utf8");
      for (const leaked of ["secretToken999999", "mySecretVal", "sk-1234567890abcdef123456", "ghp_1234567890abcdefghij1234567890"]) {
        assert.equal(rawJsonl.includes(leaked), false, `secret leaked: ${leaked}`);
      }

      // Reconstruct multi-iteration timeline & verify monotonic timestamps + commandCount
      const tl = reconstructRunTimeline(dir, started.runId);
      assert.equal(tl.featureId, "feat-a");
      assert.deepEqual(tl.iterationsObserved, [1, 2]);
      assert.equal(tl.latestPhase, "completed");
      assert.equal(tl.finalOutcome, "ok");
      assert.equal(tl.retryCount, 2);
      assert.equal(tl.escalationCount, 0);
      assert.equal(tl.commandCount >= 3, true); // 1 recorded + 2 gate records
      for (let i = 1; i < tl.events.length; i += 1) {
        assert.ok(Date.parse(tl.events[i]!.timestamp) >= Date.parse(tl.events[i - 1]!.timestamp), "non-monotonic event timestamps");
      }
      assert.equal(runCli(["events", "--run", started.runId, "--root", dir, "--json"]).exitCode, 0);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("archives completed logs with newline-safe merging, blocks active archival, and reads archived timelines", () => {
    const dir = createFixtureRepo("harness-obs-arch-");
    try {
      const ctrl = new RuntimeController(dir);
      const run1 = ctrl.startFeature("feat-a");
      assert.throws(() => archiveCompletedRunEvents(dir, { runId: run1.runId }), (e) => isHarnessError(e) && e.code === "ERR_CONCURRENT_FEATURE");
      assert.equal(archiveCompletedRunEvents(dir).skippedActiveRunId, run1.runId);

      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("escalated", { actor: "runtime" });
      ctrl.transitionPhase("idle", { actor: "human" });

      // Pre-seed archived file WITHOUT trailing newline to verify safe newline merge
      const activeFile = path.join(getActiveEventsDir(dir), `run-${run1.runId}.jsonl`);
      const firstLine = fs.readFileSync(activeFile, "utf8").trim().split("\n")[0]!;
      fs.mkdirSync(getArchivedEventsDir(dir), { recursive: true });
      fs.writeFileSync(path.join(getArchivedEventsDir(dir), `run-${run1.runId}.jsonl`), firstLine, "utf8");

      assert.equal(runCli(["events", "--archive", "--run", run1.runId, "--root", dir, "--json"]).exitCode, 0);
      assert.equal(fs.existsSync(activeFile), false);
      assert.deepEqual(listEventRuns(dir), { active: [], archived: [run1.runId] });
      const tl = reconstructRunTimeline(dir, run1.runId);
      assert.ok(tl.eventCount >= 2);
      assert.equal(buildObservabilitySummary(dir).trustNote.includes("not cryptographically tamper-proof"), true);
      assert.equal(runCli(["status", "--archive", "--root", dir, "--json"]).exitCode, 1);
    } finally {
      cleanupFixture(dir);
    }
  });
});
