import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import {
  AntigravityRuntimeAdapter,
  buildCheckerInputPacket,
  detectAntigravityCapabilities
} from "../src/adapters/antigravity-adapter.js";
import { runCli } from "../src/cli/index.js";
import { writeEvaluationRecordExclusive, writeEvaluationReportExclusive } from "../src/runtime/quality-gate.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog } from "../src/runtime/state-store.js";
import { HarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

function prepareSubmittedFeature(dir: string) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "mod.ts"), "export const x = 1;\n", "utf8");
  const ctrl = new RuntimeController(dir);
  ctrl.startFeature("feat-a");
  ctrl.transitionPhase("implementing");
  ctrl.transitionPhase("self_verifying");
  const run = ctrl.submitForReview();
  const feature = loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a");
  assert.ok(feature);
  const packet = buildCheckerInputPacket({ run, feature, modifiedFiles: ["src/mod.ts"] });
  return { ctrl, run, feature, packet };
}

describe("AntigravityRuntimeAdapter", () => {
  it("detects capabilities honestly across programmatic, agent_assisted, and manual_fresh_session modes", () => {
    const manual = detectAntigravityCapabilities({ env: {} });
    assert.equal(manual.mode, "manual_fresh_session");
    assert.equal(manual.platform, "generic");
    assert.equal(manual.workspaceIsolation, "unknown");
    assert.equal(manual.programmaticExecutorAvailable, false);
    assert.equal(manual.supportsFreshContext, false);

    const assisted = detectAntigravityCapabilities({
      env: { ANTIGRAVITY_AGENT_TOOLS: "read_file,invoke_subagent", ANTIGRAVITY_WORKSPACE_ISOLATION: "branch" }
    });
    assert.equal(assisted.mode, "agent_assisted");
    assert.equal(assisted.platform, "antigravity");
    assert.equal(assisted.workspaceIsolation, "branch");
    assert.equal(assisted.supportsFreshContext, true);

    const prog = detectAntigravityCapabilities({
      env: {},
      executor: async () => ({ ok: true, invocationId: "inv-1" })
    });
    assert.equal(prog.mode, "programmatic");
    assert.equal(prog.programmaticExecutorAvailable, true);
  });

  it("returns fallback_required (never completed) when no programmatic executor is configured", async () => {
    const dir = createFixtureRepo("harness-adp-fb-");
    try {
      const { packet } = prepareSubmittedFeature(dir);
      const manualAdapter = new AntigravityRuntimeAdapter(dir, { env: {} });
      const res1 = await manualAdapter.invokeChecker(packet);
      assert.equal(res1.status, "fallback_required");
      assert.equal(res1.mode, "manual_fresh_session");
      assert.equal(res1.errorCode, "ERR_ADAPTER_UNAVAILABLE");
      assert.ok(res1.fallbackInstructions && res1.fallbackInstructions.length > 0);

      const assistedAdapter = new AntigravityRuntimeAdapter(dir, {
        env: { ANTIGRAVITY_SUBAGENT_AVAILABLE: "1" }
      });
      const res2 = await assistedAdapter.invokeChecker(packet);
      assert.equal(res2.status, "fallback_required");
      assert.equal(res2.mode, "agent_assisted");
      assert.equal(res2.errorCode, "ERR_ADAPTER_UNAVAILABLE");
    } finally {
      cleanupFixture(dir);
    }
  });

  it("handles ok:false, thrown Error, thrown HarnessError, timeout+AbortSignal, and mock completion -> applyQualityGate PASS", async () => {
    const dir = createFixtureRepo("harness-adp-exec-");
    try {
      const { ctrl, run, packet } = prepareSubmittedFeature(dir);

      const okFalse = await new AntigravityRuntimeAdapter(dir, {
        executor: async () => ({ ok: false, invocationId: "inv-fail", errorMessage: "checker reported fail" })
      }).invokeChecker(packet);
      assert.equal(okFalse.status, "failed");
      assert.equal(okFalse.invocationId, "inv-fail");
      assert.equal(okFalse.errorCode, "ERR_QUALITY_GATE_FAILED");

      const thrownGeneric = await new AntigravityRuntimeAdapter(dir, {
        executor: async () => {
          throw new Error("transport exploded");
        }
      }).invokeChecker(packet);
      assert.equal(thrownGeneric.status, "failed");
      assert.equal(thrownGeneric.errorCode, "ERR_QUALITY_GATE_FAILED");
      assert.match(thrownGeneric.errorMessage ?? "", /transport exploded/);

      const thrownHarness = await new AntigravityRuntimeAdapter(dir, {
        executor: async () => {
          throw new HarnessError("ERR_ADAPTER_UNAVAILABLE", "bridge offline");
        }
      }).invokeChecker(packet);
      assert.equal(thrownHarness.status, "failed");
      assert.equal(thrownHarness.errorCode, "ERR_ADAPTER_UNAVAILABLE");

      let aborted = false;
      const timeoutRes = await new AntigravityRuntimeAdapter(dir, {
        executor: async ({ signal }) =>
          new Promise((resolve) => {
            signal.addEventListener("abort", () => {
              aborted = true;
            });
            const t = setTimeout(() => resolve({ ok: true, invocationId: "inv-late" }), 500);
            t.unref();
          })
      }).invokeChecker(packet, { timeoutMs: 25 });
      assert.equal(timeoutRes.status, "timeout");
      assert.equal(timeoutRes.errorCode, "ERR_TIMEOUT");
      assert.equal(aborted, true);

      // Successful mock execution integrated directly into Quality Gate PASS
      const okRes = await new AntigravityRuntimeAdapter(dir, {
        executor: async ({ repoRoot, packet: pkt }) => {
          writeEvaluationReportExclusive(repoRoot, pkt.expectedReportPath, "# Independent PASS\n");
          writeEvaluationRecordExclusive(
            repoRoot,
            pkt.expectedRecordPath,
            makeValidEvaluationRecord({
              featureId: pkt.featureId,
              runId: run.runId,
              iteration: pkt.iteration,
              snapshotHash: pkt.snapshotHash,
              reportPath: pkt.expectedReportPath
            })
          );
          return { ok: true, invocationId: "inv-pass-1" };
        }
      }).invokeChecker(packet);
      assert.equal(okRes.status, "completed");
      assert.equal(okRes.invocationId, "inv-pass-1");
      assert.ok(okRes.recordPath);

      const gated = ctrl.applyQualityGate(okRes.recordPath);
      assert.equal(gated.outcome.authorized, true);
      assert.equal(gated.featureStatus, "pass");
      assert.equal(ctrl.verify().valid, true);

      // CLI capabilities still works post-completion; handoff outside awaiting_review rejects with ERR_ILLEGAL_TRANSITION
      assert.equal(runCli(["capabilities", "--root", dir, "--json"]).exitCode, 0);
      const badHandoff = runCli(["handoff", "--root", dir, "--json"]);
      assert.equal(badHandoff.exitCode, 1);
      assert.equal((badHandoff.payload as { code: string }).code, "ERR_ILLEGAL_TRANSITION");
    } finally {
      cleanupFixture(dir);
    }
  });
});
