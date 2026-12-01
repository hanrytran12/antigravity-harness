import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALLOWED_FEATURE_STATUS_TRANSITIONS,
  ALLOWED_PHASE_TRANSITIONS,
  VALID_EXECUTION_PHASES,
  VALID_FEATURE_STATUSES,
  assertLegalFeatureStatusTransition,
  assertLegalPhaseTransition,
  isLegalPhaseTransition
} from "../src/domain/transitions.js";
import type { ExecutionPhase } from "../src/domain/types.js";
import { isHarnessError } from "../src/shared/errors.js";

describe("TransitionMatrix", () => {
  it("enforces complete 14x14 phase transition matrix for runtime role", () => {
    const phases = [...VALID_EXECUTION_PHASES];
    assert.equal(phases.length, 14);
    for (const from of phases) {
      for (const to of phases) {
        const expected = ALLOWED_PHASE_TRANSITIONS[from].has(to);
        assert.equal(isLegalPhaseTransition(from, to), expected, `${from} -> ${to}`);
        if (expected) {
          assert.doesNotThrow(() => assertLegalPhaseTransition(from, to, "runtime"));
        } else {
          assert.throws(
            () => assertLegalPhaseTransition(from, to, "runtime"),
            (err) => isHarnessError(err) && err.code === "ERR_ILLEGAL_TRANSITION"
          );
        }
      }
    }
  });

  it("enforces complete 4x4 feature status matrix and blocks pending->pass", () => {
    const statuses = [...VALID_FEATURE_STATUSES];
    assert.equal(statuses.length, 4);
    for (const from of statuses) {
      for (const to of statuses) {
        if (from === "pending" && to === "pass") {
          assert.throws(
            () => assertLegalFeatureStatusTransition(from, to, "evaluator"),
            (err) => isHarnessError(err) && err.code === "ERR_DIRECT_PASS_FORBIDDEN"
          );
          continue;
        }
        const expected = ALLOWED_FEATURE_STATUS_TRANSITIONS[from].has(to);
        if (expected) {
          const actor = from === "pending-review" ? "evaluator" : "maker";
          assert.doesNotThrow(() => assertLegalFeatureStatusTransition(from, to, actor));
        } else {
          assert.throws(
            () => assertLegalFeatureStatusTransition(from, to, "evaluator"),
            (err) => isHarnessError(err) && err.code === "ERR_ILLEGAL_TRANSITION"
          );
        }
      }
    }
    assert.throws(
      () => assertLegalFeatureStatusTransition("pending-review", "pass", "maker"),
      (err) => isHarnessError(err) && err.code === "ERR_SELF_APPROVAL_FORBIDDEN"
    );
    assert.throws(
      () => assertLegalFeatureStatusTransition("pending-review", "failed", "maker"),
      (err) => isHarnessError(err) && err.code === "ERR_SELF_APPROVAL_FORBIDDEN"
    );
  });

  it("blocks maker from entering protected phases or escaping evaluator/escalated phases", () => {
    assert.throws(
      () => assertLegalPhaseTransition("checkpointed", "awaiting_review", "maker"),
      (err) => isHarnessError(err) && err.code === "ERR_ILLEGAL_TRANSITION"
    );
    const forbiddenMakerMoves: Array<[ExecutionPhase, ExecutionPhase]> = [
      ["awaiting_review", "under_review"],
      ["awaiting_review", "recovering"],
      ["under_review", "quality_gate"],
      ["under_review", "recovering"],
      ["quality_gate", "final_verifying"],
      ["quality_gate", "retrying"],
      ["final_verifying", "completed"],
      ["escalated", "idle"],
      ["escalated", "recovering"],
      ["recovering", "under_review"],
      ["recovering", "quality_gate"]
    ];
    for (const [from, to] of forbiddenMakerMoves) {
      assert.throws(
        () => assertLegalPhaseTransition(from, to, "maker"),
        (err) => isHarnessError(err) && err.code === "ERR_SELF_APPROVAL_FORBIDDEN",
        `maker must be blocked on ${from} -> ${to}`
      );
    }
  });
});
