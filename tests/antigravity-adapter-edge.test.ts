import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { AntigravityRuntimeAdapter, buildCheckerInputPacket } from "../src/adapters/antigravity-adapter.js";
import { runCli } from "../src/cli/index.js";
import { writeEvaluationRecordExclusive } from "../src/runtime/quality-gate.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo, makeValidEvaluationRecord } from "./fixture-helper.js";

describe("AntigravityAdapterEdgeAndContainment", () => {
  it("validates packet identity, snapshotHash, unsafe paths, malformed feature IDs, and CLI handoff payload", () => {
    const dir = createFixtureRepo("harness-adp-edge-");
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "mod.ts"), "export const x = 1;\n", "utf8");
      fs.writeFileSync(path.join(dir, "plans", "feat-a.md"), "# Plan\n", "utf8");

      const ctrl = new RuntimeController(dir);
      const started = ctrl.startFeature("feat-a");
      const catalog = loadFeatureCatalog(dir);
      const featA = catalog.features.find((f) => f.id === "feat-a");
      const featB = catalog.features.find((f) => f.id === "feat-b");
      assert.ok(featA && featB);

      // Missing snapshotHash before submit
      assert.throws(
        () => buildCheckerInputPacket({ run: started, feature: featA }),
        (err) => isHarnessError(err) && err.code === "ERR_SNAPSHOT_STALE"
      );

      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      const submitted = ctrl.submitForReview();

      // Cross-feature mismatch rejected
      assert.throws(
        () => buildCheckerInputPacket({ run: submitted, feature: featB }),
        (err) => isHarnessError(err) && err.code === "ERR_STATE_INCONSISTENT"
      );

      // Malformed feature.id traversal rejected
      const evilFeat = { ...featA, id: "../evil" };
      const evilRun = { ...submitted, featureId: "../evil" };
      assert.throws(
        () => buildCheckerInputPacket({ run: evilRun, feature: evilFeat }),
        (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT"
      );

      // Unsafe planPath & modifiedFiles rejected
      assert.throws(
        () => buildCheckerInputPacket({ run: submitted, feature: featA, planPath: "../plan.md" }),
        (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT"
      );
      assert.throws(
        () => buildCheckerInputPacket({ run: submitted, feature: featA, modifiedFiles: ["../secret.txt"] }),
        (err) => isHarnessError(err) && err.code === "ERR_PATH_CONTAINMENT"
      );

      // CLI handoff payload verifies fields including plans/feat-a.md
      const cli = runCli(["handoff", "--root", dir, "--json"]);
      assert.equal(cli.exitCode, 0);
      const pkt = (cli.payload as { data: ReturnType<typeof buildCheckerInputPacket> }).data;
      assert.equal(pkt.featureId, "feat-a");
      assert.equal(pkt.freshContextRequired, true);
      assert.equal(pkt.makerHistoryIncluded, false);
      assert.equal(pkt.requiredInputFiles.includes("plans/feat-a.md"), true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("rejects invalid timeoutMs and detects missing, partial, empty, traversal, and symlink-escaping outputs", async () => {
    const dir = createFixtureRepo("harness-adp-out-");
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "harness-adp-out-ext-"));
    try {
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "mod.ts"), "export const x = 1;\n", "utf8");
      const ctrl = new RuntimeController(dir);
      ctrl.startFeature("feat-a");
      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      const run = ctrl.submitForReview();
      const featA = loadFeatureCatalog(dir).features.find((f) => f.id === "feat-a");
      assert.ok(featA);
      const packet = buildCheckerInputPacket({ run, feature: featA });

      const baseAdapter = new AntigravityRuntimeAdapter(dir, {
        executor: async () => ({ ok: true, invocationId: "inv-0" })
      });
      await assert.rejects(
        () => baseAdapter.invokeChecker(packet, { timeoutMs: 0 }),
        (err) => isHarnessError(err) && err.code === "ERR_CLI_USAGE"
      );
      await assert.rejects(
        () => baseAdapter.invokeChecker(packet, { timeoutMs: -5 }),
        (err) => isHarnessError(err) && err.code === "ERR_CLI_USAGE"
      );

      // 1. Both missing
      const bothMissing = await baseAdapter.invokeChecker(packet);
      assert.equal(bothMissing.status, "missing_output");

      // 2. Partial missing (record exists, report missing)
      writeEvaluationRecordExclusive(
        dir,
        packet.expectedRecordPath,
        makeValidEvaluationRecord({
          featureId: "feat-a",
          runId: run.runId,
          iteration: 1,
          snapshotHash: run.snapshotHash ?? "",
          reportPath: packet.expectedReportPath
        })
      );
      const partialMissing = await baseAdapter.invokeChecker(packet);
      assert.equal(partialMissing.status, "missing_output");

      // 3. Empty (0-byte) report file rejected as missing_output
      fs.writeFileSync(path.join(dir, packet.expectedReportPath), "", "utf8");
      const emptyReport = await baseAdapter.invokeChecker(packet);
      assert.equal(emptyReport.status, "missing_output");
      assert.equal(emptyReport.errorCode, "ERR_QUALITY_GATE_FAILED");

      // 4. Traversal & symlink-escaping output rejected with ERR_PATH_CONTAINMENT
      const traversal = await new AntigravityRuntimeAdapter(dir, {
        executor: async () => ({ ok: true, invocationId: "inv-trav", recordPath: "../outside.json" })
      }).invokeChecker(packet);
      assert.equal(traversal.status, "missing_output");
      assert.equal(traversal.errorCode, "ERR_PATH_CONTAINMENT");

      fs.writeFileSync(path.join(outside, "forged.md"), "# forged\n", "utf8");
      fs.symlinkSync(outside, path.join(dir, "evaluations", "esc"), process.platform === "win32" ? "junction" : "dir");
      const symEsc = await new AntigravityRuntimeAdapter(dir, {
        executor: async () => ({ ok: true, invocationId: "inv-sym", reportPath: "evaluations/esc/forged.md" })
      }).invokeChecker(packet);
      assert.equal(symEsc.status, "missing_output");
      assert.equal(symEsc.errorCode, "ERR_PATH_CONTAINMENT");
    } finally {
      cleanupFixture(dir);
      cleanupFixture(outside);
    }
  });
});
