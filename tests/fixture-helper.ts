import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export function createFixtureRepo(prefix = "harness-fsm-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, "evaluations"), { recursive: true });
  fs.mkdirSync(path.join(dir, "plans"), { recursive: true });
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
