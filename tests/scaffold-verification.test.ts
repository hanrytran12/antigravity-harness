import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli/index.js";
import { computeRubricStats, validateEvaluationRecordSchema } from "../src/domain/evaluation-schema.js";
import { VALID_EXECUTION_PHASES } from "../src/domain/transitions.js";
import { isValidRuntimeEvent } from "../src/runtime/event-fs.js";
import { loadFeatureCatalog, loadRuntimeState } from "../src/runtime/state-store.js";
import { cleanupFixture, runBashInWorkspace, runGitInWorkspace, writeVerdictArtifacts } from "./e2e-helper.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function chmodExec(filePath: string): void {
  if (process.platform !== "win32") fs.chmodSync(filePath, 0o755);
}

function scaffoldFreshV2Project(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-scaffold-v2-"));
  try {
    const copyFiles = [
      ".gitignore", ".gitattributes", "AGENTS.md", "ANTIGRAVITY.md", "README.md",
      "maker-prompt.md", "checker-prompt.md", "evaluator-rubric.md",
      "clean-state-checklist.md", "quality-document.md", "init.sh",
      "docs/ARCHITECTURE.md", "docs/PRODUCT.md", "docs/RELIABILITY.md",
      "skills/harness-creator/SKILL.md", "tools/audit-harness.sh", "tools/ci-verify.sh",
      ".github/workflows/harness-ci.yml"
    ];
    for (const rel of copyFiles) {
      const dest = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, rel), dest);
      if (rel.endsWith(".sh")) chmodExec(dest);
    }
    fs.mkdirSync(path.join(dir, "evaluations"), { recursive: true });
    fs.mkdirSync(path.join(dir, "plans"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "progress.md"), "# Progress Log\n\n## Session 0 - Scaffold\n", "utf8");
    fs.writeFileSync(path.join(dir, "session-handoff.md"), "# Session Handoff\n\n### Loop State\n- Current feature: feat-1\n", "utf8");
    fs.writeFileSync(path.join(dir, "loop-state.md"), "# Loop State\n\n## Current Feature\n- ID: feat-1\n", "utf8");
    fs.writeFileSync(path.join(dir, "plans", "feat-1.md"), "# Plan feat-1\n\n## Acceptance Criteria\n- App exports greeting\n\n## Planned Files\n- `plans/feat-1.md`\n- `src/app.ts`\n", "utf8");
    fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const ready = false;\n", "utf8");
    const pkg = { name: "fresh-v2-app", version: "1.0.0", scripts: { check: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(0)\"" } };
    fs.writeFileSync(path.join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(dir, "package-lock.json"), "{\"name\":\"fresh-v2-app\",\"lockfileVersion\":3}\n", "utf8");
    const catalog = {
      schemaVersion: "2.0.0", project: "fresh-v2-app", description: "Freshly scaffolded V2 project",
      features: [{
        id: "feat-1", name: "Initial Greeting", description: "Export ready flag",
        priority: "P0", dependencies: [], acceptanceCriteria: ["Exports ready=true"],
        status: "pending", evidencePath: null, evidence: null, testedAt: null, verifiedBy: null, verifiedAt: null, loopIterations: 0
      }]
    };
    fs.writeFileSync(path.join(dir, "feature_list.json"), `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
    runGitInWorkspace(dir, ["init"]);
    runGitInWorkspace(dir, ["config", "user.email", "scaffold@example.test"]);
    runGitInWorkspace(dir, ["config", "user.name", "Harness Scaffold"]);
    runGitInWorkspace(dir, ["add", "-A"]);
    runGitInWorkspace(dir, ["commit", "-m", "chore: initial v2 scaffold"]);
    return dir;
  } catch (err) {
    cleanupFixture(dir);
    throw err;
  }
}

describe("HarnessV2ScaffoldAndDocsAudit", () => {
  it("runs full V2 lifecycle cleanly on a newly scaffolded project and passes all audits & CI checks", () => {
    const dir = scaffoldFreshV2Project();
    try {
      for (const [cwd, args] of [
        [dir, ["init.sh"]], [dir, ["tools/audit-harness.sh", "."]],
        [REPO_ROOT, ["tools/ci-verify.sh", "--static", dir]], [REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]]
      ] as const) {
        const res = runBashInWorkspace(cwd, args);
        assert.equal(res.status, 0, res.stdout + res.stderr);
      }
      assert.equal(runCli(["bootstrap", "--verify-only", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["context", "--persist", "--root", dir, "--json"]).exitCode, 0);

      assert.equal(runCli(["start", "feat-1", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["transition", "implementing", "--reason", "plan ready", "--root", dir, "--json"]).exitCode, 0);
      fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const ready = true;\n", "utf8");
      assert.equal(runCli(["scope-check", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["transition", "self_verifying", "--reason", "checks pass", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["submit", "--root", dir, "--json"]).exitCode, 0);
      const handoff = runCli(["handoff", "--root", dir, "--json"]);
      assert.equal(handoff.exitCode, 0);
      const pkt = (handoff.payload as { data: { featureId: string; runId: string; makerHistoryIncluded: boolean } }).data;
      assert.equal(pkt.featureId, "feat-1");
      assert.equal(pkt.makerHistoryIncluded, false);

      const run = loadRuntimeState(dir).activeRun!;
      const { recordPath } = writeVerdictArtifacts(dir, {
        featureId: "feat-1", runId: run.runId, iteration: 1, snapshotHash: run.snapshotHash ?? "", verdict: "PASS"
      });
      assert.equal(runCli(["gate", recordPath, "--root", dir, "--json"]).exitCode, 0);
      assert.equal(loadFeatureCatalog(dir).features[0]?.status, "pass");
      assert.equal(loadRuntimeState(dir).activeRun, null);
      assert.equal(runCli(["verify", "--root", dir, "--json"]).exitCode, 0);
      const arch = runCli(["events", "--archive", "--root", dir, "--json"]);
      assert.equal(arch.exitCode, 0);
      assert.deepEqual((arch.payload as { data: { archivedRunIds: string[] } }).data.archivedRunIds, [run.runId]);
      assert.equal(runBashInWorkspace(REPO_ROOT, ["tools/ci-verify.sh", "--state", dir]).status, 0);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("migrates a V1 feature_list.json transparently without resetting legacy passed features", () => {
    const dir = scaffoldFreshV2Project();
    try {
      fs.writeFileSync(path.join(dir, "evaluations", "evaluation-report-legacy-v1-iter-1.md"), "# Legacy V1 PASS\n", "utf8");
      const v1Catalog = {
        project: "legacy-v1-app", description: "V1 repo without schemaVersion",
        features: [
          {
            id: "legacy-v1", name: "Legacy V1 Feature", description: "Passed under v1",
            status: "pass", evidencePath: "evaluations/evaluation-report-legacy-v1-iter-1.md",
            evidence: { note: "v1" }, testedAt: "2026-12-01T10:00:00Z", verifiedBy: "evaluator", verifiedAt: "2026-12-01T10:05:00Z", loopIterations: 1
          },
          {
            id: "feat-1", name: "New V2 Feature", description: "Pending migration feature",
            acceptanceCriteria: ["Runs under V2"], status: "pending", evidencePath: null, evidence: null, testedAt: null, verifiedBy: null, verifiedAt: null, loopIterations: 0
          }
        ]
      };
      fs.writeFileSync(path.join(dir, "feature_list.json"), `${JSON.stringify(v1Catalog, null, 2)}\n`, "utf8");
      assert.equal(loadFeatureCatalog(dir).features[0]?.status, "pass");
      assert.equal(runCli(["verify", "--root", dir, "--json"]).exitCode, 0);
      assert.equal(runCli(["start", "feat-1", "--root", dir, "--json"]).exitCode, 0);
      const upgraded = loadFeatureCatalog(dir);
      assert.equal(upgraded.schemaVersion, "2.0.0");
      assert.equal(upgraded.features[0]?.status, "pass");
      assert.equal(upgraded.features[0]?.verifiedBy, "evaluator");
      assert.equal(runCli(["verify", "--root", dir, "--json"]).exitCode, 0);
      const rAudit = runBashInWorkspace(dir, ["tools/audit-harness.sh", "."]);
      assert.equal(rAudit.status, 0, rAudit.stdout + rAudit.stderr);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("verifies doc alignment, <200 lines, pure LF, all 17 CLI commands, all 14 phases, event schema, and quality-document score parity", () => {
    const docs = [
      "README.md", "AGENTS.md", "ANTIGRAVITY.md", "maker-prompt.md", "checker-prompt.md",
      "evaluator-rubric.md", "quality-document.md", "clean-state-checklist.md", "progress.md",
      "session-handoff.md", "loop-state.md", "docs/ARCHITECTURE.md", "docs/PRODUCT.md",
      "docs/RELIABILITY.md", "docs/E2E-VERIFICATION.md", "docs/CI-ENFORCEMENT.md", "skills/harness-creator/SKILL.md"
    ];
    for (const rel of docs) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      const lines = (content.endsWith("\n") ? content.slice(0, -1) : content).split("\n").length;
      assert.ok(!content.includes("\r"), `${rel} must use pure LF`);
      assert.ok(lines < 200, `${rel} has ${lines} lines (must be < 200)`);
      assert.doesNotMatch(content, /\[Your system here\]|\[feature-one\]|\[Describe the system purpose/, `${rel} has stale placeholder`);
    }
    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    for (const cmd of [
      "status", "start", "transition", "submit", "snapshot", "capabilities", "handoff",
      "gate", "resume", "recover", "bootstrap", "context", "scope-check", "scope-approve", "events", "scaffold", "verify"
    ]) assert.ok(readme.includes(`\`${cmd}`), `README.md missing CLI command: ${cmd}`);
    assert.match(readme, /package-lock\.json/);
    assert.match(readme, /Not Cryptographic Isolation/i);

    // All 14 ExecutionPhase values documented in docs/ARCHITECTURE.md
    const arch = fs.readFileSync(path.join(REPO_ROOT, "docs/ARCHITECTURE.md"), "utf8");
    for (const phase of VALID_EXECUTION_PHASES) assert.ok(arch.includes(phase), `docs/ARCHITECTURE.md missing phase: ${phase}`);

    // docs/RELIABILITY.md JSONL example conforms to isValidRuntimeEvent() with top-level command/exitCode
    const relDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/RELIABILITY.md"), "utf8");
    const jsonBlock = /```json\n([\s\S]*?)\n```/.exec(relDoc);
    assert.ok(jsonBlock && jsonBlock[1], "docs/RELIABILITY.md must include JSON example");
    const parsedEvent = JSON.parse(jsonBlock[1]) as Record<string, unknown>;
    assert.equal(isValidRuntimeEvent(parsedEvent), true);
    assert.equal(typeof parsedEvent.command, "string");
    assert.equal(typeof parsedEvent.exitCode, "number");

    // quality-document.md score rows match actual passing evaluation-record-*.json files verbatim
    const qDoc = fs.readFileSync(path.join(REPO_ROOT, "quality-document.md"), "utf8");
    const evalDir = path.join(REPO_ROOT, "evaluations");
    for (const f of fs.readdirSync(evalDir).filter((x) => x.startsWith("evaluation-record-") && x.endsWith(".json"))) {
      const rec = validateEvaluationRecordSchema(JSON.parse(fs.readFileSync(path.join(evalDir, f), "utf8")));
      if (rec.verdict !== "PASS" || rec.featureId === "harness-v2-final-audit") continue;
      const stats = computeRubricStats(rec.rubricScores);
      assert.ok(
        qDoc.includes(`| \`${rec.featureId}\` | Iter ${rec.iteration} | \`${stats.average.toFixed(2)} / 5.00\` | \`${stats.minScore} / ${stats.evidenceScore}\` |`),
        `quality-document.md score mismatch for ${rec.featureId} iter ${rec.iteration}`
      );
    }
    assert.doesNotMatch(fs.readFileSync(path.join(REPO_ROOT, "skills/harness-creator/SKILL.md"), "utf8"), /-\s*`evaluation-report\.md`/);
  });
});
