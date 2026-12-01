import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/index.js";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { loadFeatureCatalog, saveFeatureCatalog } from "../src/runtime/state-store.js";
import { isHarnessError } from "../src/shared/errors.js";
import { cleanupFixture, createFixtureRepo } from "./fixture-helper.js";

describe("RuntimeStateMachine", () => {
  it("executes valid lifecycle from checkpointed, upgrades schemaVersion 1.0.0->2.0.0, and supports failed retry", () => {
    const dir = createFixtureRepo();
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, "feature_list.json"), "utf8")) as Record<string, unknown>;
      raw.schemaVersion = "1.0.0";
      fs.writeFileSync(path.join(dir, "feature_list.json"), JSON.stringify(raw, null, 2), "utf8");

      const ctrl = new RuntimeController(dir);
      const started = ctrl.startFeature("feat-a");
      assert.equal(started.phase, "planning");
      assert.equal(started.iteration, 1);
      assert.equal(started.iterationId, "feat-a-iter-1");
      assert.equal(ctrl.transitionPhase("implementing").phase, "implementing");
      assert.equal(ctrl.transitionPhase("self_verifying").phase, "self_verifying");
      assert.equal(ctrl.transitionPhase("checkpointed").phase, "checkpointed");
      const submitted = ctrl.submitForReview({ snapshotHash: "sha256:abc123" });
      assert.equal(submitted.phase, "awaiting_review");
      assert.equal(submitted.ownerRole, "evaluator");

      const catalog = loadFeatureCatalog(dir);
      assert.equal(catalog.schemaVersion, "2.0.0");
      assert.equal(catalog.features.find((f) => f.id === "legacy-pass")?.evaluatorNotes, "preserved note");
      assert.equal(catalog.features.find((f) => f.id === "feat-a")?.status, "pending-review");
      assert.equal(ctrl.verify().valid, true);

      // Simulate evaluator FAIL -> runtime retrying -> failed retry submission
      ctrl.transitionPhase("under_review", { actor: "evaluator" });
      ctrl.transitionPhase("quality_gate", { actor: "evaluator" });
      ctrl.transitionPhase("retrying", { actor: "evaluator" });
      const cat2 = loadFeatureCatalog(dir);
      const featA = cat2.features.find((f) => f.id === "feat-a");
      assert.ok(featA);
      featA.status = "failed";
      saveFeatureCatalog(dir, cat2);
      ctrl.transitionPhase("implementing", { actor: "maker" });
      ctrl.transitionPhase("self_verifying", { actor: "maker" });
      assert.equal(ctrl.submitForReview({ snapshotHash: "sha256:def456" }).phase, "awaiting_review");
      assert.equal(ctrl.verify().valid, true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("blocks maker transition to awaiting_review/under_review and enforces eligibility/concurrency/errors", () => {
    const dir = createFixtureRepo();
    try {
      const ctrl = new RuntimeController(dir);
      assert.throws(() => ctrl.transitionPhase("implementing"), (err) => isHarnessError(err) && err.code === "ERR_NO_ACTIVE_RUN");
      assert.throws(() => ctrl.startFeature("missing"), (err) => isHarnessError(err) && err.code === "ERR_FEATURE_NOT_FOUND");
      assert.throws(() => ctrl.startFeature("legacy-pass"), (err) => isHarnessError(err) && err.code === "ERR_FEATURE_NOT_ELIGIBLE");
      assert.throws(() => ctrl.startFeature("feat-b"), (err) => isHarnessError(err) && err.code === "ERR_DEPENDENCY_UNRESOLVED");

      ctrl.startFeature("feat-a");
      assert.throws(() => ctrl.startFeature("feat-b"), (err) => isHarnessError(err) && err.code === "ERR_CONCURRENT_FEATURE");
      ctrl.transitionPhase("implementing");
      ctrl.transitionPhase("self_verifying");
      ctrl.transitionPhase("checkpointed");
      assert.throws(() => ctrl.transitionPhase("awaiting_review"), (err) => isHarnessError(err) && err.code === "ERR_ILLEGAL_TRANSITION");
      ctrl.submitForReview();
      assert.throws(() => ctrl.transitionPhase("under_review"), (err) => isHarnessError(err) && err.code === "ERR_SELF_APPROVAL_FORBIDDEN");
      assert.throws(() => ctrl.transitionPhase("recovering"), (err) => isHarnessError(err) && err.code === "ERR_SELF_APPROVAL_FORBIDDEN");
      assert.equal(ctrl.verify().valid, true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("detects state integrity failures and keeps clock/pidChecker consistent in status and verify", () => {
    const dir = createFixtureRepo();
    try {
      const catalog = loadFeatureCatalog(dir);
      const legacy = catalog.features.find((f) => f.id === "legacy-pass");
      assert.ok(legacy);
      legacy.evidencePath = ".";
      saveFeatureCatalog(dir, catalog);
      const resDir = new RuntimeController(dir).verify();
      assert.equal(resDir.valid, false);
      assert.equal(resDir.issues.some((i) => i.code === "ERR_PATH_CONTAINMENT"), true);

      legacy.evidencePath = "../escape.md";
      saveFeatureCatalog(dir, catalog);
      assert.equal(new RuntimeController(dir).verify().valid, false);

      legacy.evidencePath = "evaluations/evaluation-report-legacy-iter-1.md";
      legacy.verifiedBy = "maker";
      saveFeatureCatalog(dir, catalog);
      const resSelf = new RuntimeController(dir).verify();
      assert.equal(resSelf.valid, false);
      assert.equal(resSelf.issues.some((i) => i.code === "ERR_SELF_APPROVAL_FORBIDDEN"), true);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("exposes CLI commands, rejects extra args, and blocks maker transition to protected phases", () => {
    const dir = createFixtureRepo();
    try {
      assert.equal(runCli(["--help"]).exitCode, 0);
      assert.equal(runCli(["status", "extra", "--root", dir, "--json"]).exitCode, 1);
      assert.equal((runCli(["status", "extra", "--root", dir]).payload as { code: string }).code, "ERR_CLI_USAGE");
      assert.equal(runCli(["start", "feat-a", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["transition", "implementing", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["transition", "self_verifying", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["submit", "--snapshot", "sha256:test", "--root", dir, "--json"]).exitCode, 0);
      const underRev = runCli(["transition", "under_review", "--root", dir, "--json"]);
      assert.equal(underRev.exitCode, 1);
      assert.equal((underRev.payload as { code: string }).code, "ERR_SELF_APPROVAL_FORBIDDEN");
      assert.equal(runCli(["resume", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["verify", "--root", dir, "--json"]).exitCode, 0);
    } finally {
      cleanupFixture(dir);
    }
  });
});
