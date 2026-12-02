import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { EvaluationRecord } from "../src/domain/evaluation-schema.js";

export function makeValidEvaluationRecord(
  overrides: Partial<EvaluationRecord> & {
    readonly featureId: string;
    readonly runId: string;
    readonly iteration: number;
    readonly snapshotHash: string;
    readonly reportPath: string;
  }
): EvaluationRecord {
  return {
    schemaVersion: "2.0.0",
    featureId: overrides.featureId,
    runId: overrides.runId,
    iteration: overrides.iteration,
    iterationId: overrides.iterationId ?? `${overrides.featureId}-iter-${overrides.iteration}`,
    evaluatedAt: overrides.evaluatedAt ?? "2026-12-01T20:00:00Z",
    evaluatedBy: overrides.evaluatedBy ?? "evaluator",
    verdict: overrides.verdict ?? "PASS",
    snapshotHash: overrides.snapshotHash,
    gitHead: overrides.gitHead,
    reportPath: overrides.reportPath,
    evidenceQuality: overrides.evidenceQuality ?? "SPECIFIC",
    rubricScores: overrides.rubricScores ?? {
      buildCompile: 5,
      harnessCompleteness: 5,
      documentationQuality: 4,
      stateManagement: 5,
      verificationMechanisms: 5,
      scopeControl: 5,
      sessionLifecycle: 4,
      makerCheckerLoop: 5,
      evidenceQuality: 5
    },
    commands: overrides.commands ?? [
      { command: "npm test", exitCode: 0, status: "PASS", mandatory: true, summary: "all passed" }
    ],
    automaticFailReasons: overrides.automaticFailReasons ?? [],
    issues: overrides.issues ?? { blocking: [], nonBlocking: [] }
  };
}

export function createFixtureRepo(prefix = "harness-fsm-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, "evaluations"), { recursive: true });
  fs.mkdirSync(path.join(dir, "plans"), { recursive: true });
  fs.writeFileSync(path.join(dir, "plans", "feat-a.md"), "# Plan feat-a\n\n## Planned Files\n- `src/**`\n", "utf8");
  fs.writeFileSync(path.join(dir, "plans", "feat-b.md"), "# Plan feat-b\n\n## Planned Files\n- `src/**`\n", "utf8");
  fs.writeFileSync(path.join(dir, "evaluations", "evaluation-report-legacy-iter-1.md"), "# PASS\n", "utf8");
  const catalog = {
    project: "fixture",
    description: "v1 fixture",
    features: [
      {
        id: "legacy-pass",
        name: "Legacy Pass",
        description: "existing verified feature",
        status: "pass",
        evidencePath: "evaluations/evaluation-report-legacy-iter-1.md",
        evidence: { note: "legacy" },
        testedAt: "2026-12-01T10:00:00Z",
        verifiedBy: "evaluator",
        verifiedAt: "2026-12-01T10:05:00Z",
        loopIterations: 1,
        evaluatorNotes: "preserved note"
      },
      {
        id: "feat-a",
        name: "Feature A",
        description: "first pending",
        dependencies: ["legacy-pass"],
        acceptanceCriteria: ["criterion 1"],
        status: "pending",
        evidencePath: null,
        evidence: null,
        testedAt: null,
        verifiedBy: null,
        verifiedAt: null,
        loopIterations: 0
      },
      {
        id: "feat-b",
        name: "Feature B",
        description: "depends on feat-a",
        dependencies: ["feat-a"],
        acceptanceCriteria: ["criterion 2"],
        status: "pending",
        evidencePath: null,
        evidence: null,
        testedAt: null,
        verifiedBy: null,
        verifiedAt: null,
        loopIterations: 0
      }
    ]
  };
  fs.writeFileSync(path.join(dir, "feature_list.json"), `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  return dir;
}

export function cleanupFixture(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}
