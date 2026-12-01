import * as fs from "node:fs";
import {
  computeRubricStats,
  validateEvaluationRecordSchema,
  type EvaluationRecord
} from "../domain/evaluation-schema.js";
import { readJsonSync } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import {
  assertSafeRelativePath,
  resolveContainedEvaluationFile,
  resolveContainedWritePath
} from "../shared/path-guard.js";
import { computeSourceSnapshot } from "../shared/snapshot-hash.js";

export interface QualityGateContext {
  readonly featureId: string;
  readonly runId: string;
  readonly iteration: number;
  readonly iterationId: string;
  readonly expectedSnapshotHash: string;
  readonly checkLiveSnapshot?: boolean;
}

export interface QualityGateOutcome {
  readonly authorized: boolean;
  readonly verdict: "PASS" | "FAIL";
  readonly record: EvaluationRecord;
  readonly rubricAverage: number;
  readonly minScore: number;
  readonly reasons: string[];
}

export function writeEvaluationRecordExclusive(
  repoRoot: string,
  relativePath: string,
  record: EvaluationRecord
): string {
  const cleanRel = assertSafeRelativePath(relativePath, "evaluations");
  validateEvaluationRecordSchema(record);
  const fullPath = resolveContainedWritePath(repoRoot, cleanRel);
  writeExclusiveText(fullPath, cleanRel, `${JSON.stringify(record, null, 2)}\n`);
  return cleanRel;
}

export function writeEvaluationReportExclusive(
  repoRoot: string,
  relativePath: string,
  markdown: string
): string {
  const cleanRel = assertSafeRelativePath(relativePath, "evaluations");
  if (!markdown.trim()) {
    throw new HarnessError("ERR_QUALITY_GATE_FAILED", "Evaluation report content cannot be empty");
  }
  const fullPath = resolveContainedWritePath(repoRoot, cleanRel);
  writeExclusiveText(fullPath, cleanRel, markdown);
  return cleanRel;
}

export function evaluateQualityGate(
  repoRoot: string,
  recordRelativePath: string,
  context: QualityGateContext
): QualityGateOutcome {
  const recordFullPath = resolveContainedEvaluationFile(repoRoot, recordRelativePath);
  const raw = readJsonSync<unknown>(recordFullPath);
  const record = validateEvaluationRecordSchema(raw);
  resolveContainedEvaluationFile(repoRoot, record.reportPath);
  assertIdentityMatches(record, context);

  if (record.evaluatedBy !== "evaluator") {
    throw new HarnessError(
      "ERR_SELF_APPROVAL_FORBIDDEN",
      `Evaluation record evaluatedBy must be 'evaluator', got '${record.evaluatedBy}'`
    );
  }
  if (record.snapshotHash !== context.expectedSnapshotHash) {
    throw new HarnessError("ERR_SNAPSHOT_STALE", "Evaluation snapshotHash does not match submitted snapshot", {
      expected: context.expectedSnapshotHash,
      actual: record.snapshotHash
    });
  }
  if (context.checkLiveSnapshot !== false) {
    const live = computeSourceSnapshot(repoRoot);
    if (live.snapshotHash !== record.snapshotHash) {
      throw new HarnessError(
        "ERR_SNAPSHOT_STALE",
        "Reviewed source files changed after evaluation; stale approval rejected",
        { evaluatedSnapshot: record.snapshotHash, currentSnapshot: live.snapshotHash }
      );
    }
  }

  const stats = computeRubricStats(record.rubricScores);
  const reasons = collectRejectionReasons(record, stats);
  if (record.verdict === "FAIL") {
    return {
      authorized: false,
      verdict: "FAIL",
      record,
      rubricAverage: stats.average,
      minScore: stats.minScore,
      reasons: reasons.length > 0 ? reasons : ["Evaluator verdict is FAIL"]
    };
  }
  if (reasons.length > 0) {
    throw new HarnessError("ERR_QUALITY_GATE_FAILED", `PASS verdict rejected by quality gate: ${reasons.join("; ")}`, {
      reasons,
      rubricAverage: stats.average
    });
  }
  return { authorized: true, verdict: "PASS", record, rubricAverage: stats.average, minScore: stats.minScore, reasons: [] };
}

function writeExclusiveText(fullPath: string, cleanRel: string, content: string): void {
  try {
    const fd = fs.openSync(fullPath, "wx", 0o644);
    try {
      fs.writeFileSync(fd, content, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      throw new HarnessError("ERR_QUALITY_GATE_FAILED", `Refusing to overwrite existing evaluation artifact: ${cleanRel}`, {
        relativePath: cleanRel
      });
    }
    throw new HarnessError("ERR_IO_ATOMIC_WRITE", `Failed to write evaluation artifact: ${cleanRel}`, {
      cause: err instanceof Error ? err.message : String(err)
    });
  }
}

function assertIdentityMatches(record: EvaluationRecord, ctx: QualityGateContext): void {
  const mismatches: string[] = [];
  if (record.featureId !== ctx.featureId) {
    mismatches.push(`featureId (${record.featureId} != ${ctx.featureId})`);
  }
  if (record.runId !== ctx.runId) {
    mismatches.push(`runId (${record.runId} != ${ctx.runId})`);
  }
  if (record.iteration !== ctx.iteration) {
    mismatches.push(`iteration (${record.iteration} != ${ctx.iteration})`);
  }
  if (record.iterationId !== ctx.iterationId) {
    mismatches.push(`iterationId (${record.iterationId} != ${ctx.iterationId})`);
  }
  if (mismatches.length > 0) {
    throw new HarnessError("ERR_QUALITY_GATE_FAILED", `Evaluation record identity mismatch: ${mismatches.join(", ")}`, {
      mismatches
    });
  }
}

function collectRejectionReasons(
  record: EvaluationRecord,
  stats: { readonly average: number; readonly minScore: number; readonly evidenceScore: number }
): string[] {
  const reasons: string[] = [];
  if (record.evidenceQuality !== "SPECIFIC") {
    reasons.push(`evidenceQuality is '${record.evidenceQuality}' (must be SPECIFIC)`);
  }
  if (record.automaticFailReasons.length > 0) {
    reasons.push(`automaticFailReasons present: ${record.automaticFailReasons.join(", ")}`);
  }
  if (record.issues.blocking.length > 0) {
    reasons.push(`blocking issues unresolved (${record.issues.blocking.length})`);
  }
  const mandatoryCmds = record.commands.filter((c) => c.mandatory);
  if (mandatoryCmds.length === 0) {
    reasons.push("at least one mandatory verification command is required for PASS");
  }
  const failedMandatory = mandatoryCmds.filter((c) => c.status !== "PASS" || c.exitCode !== 0);
  if (failedMandatory.length > 0) {
    reasons.push(`mandatory commands did not pass: ${failedMandatory.map((c) => `${c.command} (${c.status}/${c.exitCode})`).join(", ")}`);
  }
  if (stats.average < 4.0) {
    reasons.push(`rubric average ${stats.average} < 4.0`);
  }
  if (stats.minScore < 3) {
    reasons.push(`minimum rubric score ${stats.minScore} < 3`);
  }
  if (stats.evidenceScore < 4) {
    reasons.push(`evidence quality score ${stats.evidenceScore} < 4`);
  }
  return reasons;
}
