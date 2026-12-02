import type { FeatureCatalog } from "../domain/types.js";
import { normalizeLf } from "./scaffold-helpers.js";

export function adaptHarnessDocForConsumer(relPath: string, rawContent: string): string {
  let out = normalizeLf(rawContent).replaceAll("node dist/src/cli/index.js", "npx harness");
  if (relPath === "AGENTS.md") {
    out = out.replace(
      "See [ANTIGRAVITY.md](ANTIGRAVITY.md) for platform adapter boundaries and [README.md](README.md) for full CLI, recovery, trust-model, and migration documentation.",
      "See [ANTIGRAVITY.md](ANTIGRAVITY.md) for platform adapter boundaries and run `npx harness --help` for the full CLI contract."
    );
  } else if (relPath === "ANTIGRAVITY.md") {
    out = out
      .replaceAll("([docs/CI-ENFORCEMENT.md](docs/CI-ENFORCEMENT.md))", "(.github/workflows/harness-ci.yml)")
      .replaceAll("(`src/adapters/`)", "(`antigravity-harness`)")
      .replaceAll("keep `AGENTS.md`, `src/domain/`, `src/runtime/`, and Maker-Checker prompts unchanged", "keep `AGENTS.md`, the `antigravity-harness` runtime, and Maker-Checker prompts unchanged")
      .replaceAll(", `npm run test:e2e`", "");
  } else if (relPath === "maker-prompt.md") {
    out = out.replaceAll(", `bash tools/test-init.sh`, `bash tools/test-audit-harness.sh`", "");
  } else if (relPath === "checker-prompt.md") {
    out = out
      .replaceAll("`src/domain/evaluation-schema.ts`", "`node_modules/antigravity-harness/dist/src/domain/evaluation-schema.d.ts`")
      .replaceAll("`npm run check` and `npm run build`", "`npm run check` (and `npm run build` if defined)")
      .replaceAll(", `bash tools/test-init.sh`, `bash tools/test-audit-harness.sh`", "");
  }
  return normalizeLf(out);
}

export function buildScaffoldFeatureCatalog(projectName: string): FeatureCatalog {
  return {
    schemaVersion: "2.0.0",
    project: projectName,
    description: `${projectName} feature roadmap governed by Antigravity Harness V2.`,
    features: [{
      id: "initial-setup",
      name: "Initial Project Setup",
      description: `Configure verification scripts, product/architecture docs, and baseline checks for ${projectName}.`,
      priority: "P0",
      dependencies: [],
      acceptanceCriteria: [
        "package.json defines passing non-placeholder check and test scripts",
        "docs/PRODUCT.md and docs/ARCHITECTURE.md reflect the real application architecture and scope",
        "bash init.sh, bash tools/audit-harness.sh ., and npx harness verify --json exit 0"
      ],
      status: "pending",
      evidencePath: null,
      evidence: null,
      testedAt: null,
      verifiedBy: null,
      verifiedAt: null,
      loopIterations: 0
    }]
  };
}

export function buildConsumerWorkflowYml(): string {
  return [
    "name: Harness CI", "", "on:", "  push:", "    branches: [main]", "  pull_request:", "    branches: [main]",
    "  workflow_dispatch:", "", "permissions:", "  contents: read", "", "concurrency:",
    "  group: harness-ci-${{ github.ref }}", "  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}", "",
    "jobs:", "  harness-quality-gate:", "    name: Harness Quality Gate (${{ matrix.os }})",
    "    runs-on: ${{ matrix.os }}", "    timeout-minutes: 15", "    strategy:", "      fail-fast: false",
    "      matrix:", "        os: [ubuntu-latest, windows-latest]", "    defaults:", "      run:", "        shell: bash",
    "    steps:", "      - name: Checkout repository", "        uses: actions/checkout@v4",
    "      - name: Setup Node.js 22", "        uses: actions/setup-node@v4", "        with:",
    "          node-version: \"22\"", "          cache: npm",
    "      - name: Install dependencies (lockfile-pinned)", "        run: npm ci",
    "      - name: Verify shell syntax, LF line endings, and workflow hygiene",
    "        run: bash tools/ci-verify.sh --static .",
    "      - name: Run type-check and automated tests", "        run: |", "          npm run check", "          npm test",
    "      - name: Run read-only initialization and runtime bootstrap verification", "        run: |",
    "          bash init.sh", "          npx harness bootstrap --verify-only --json",
    "      - name: Run structural audit and canonical state / PASS integrity verification",
    "        run: bash tools/ci-verify.sh --state .", ""
  ].join("\n");
}

export function buildConsumerTemplates(projectName: string, dateStr: string): Record<string, string> {
  return {
    "progress.md": `# Progress Log\n\n> Updated by the generator agent at the end of each session.\n\n## Session 0 - Harness V2 Scaffold (${dateStr})\n\n**Date**: ${dateStr}\n**Goal**: Bootstrap Antigravity Harness V2 governance for \`${projectName}\`\n**What was done**:\n- Scaffolded Antigravity Harness V2 instructions, Maker-Checker prompts, verification scripts, and CI workflow via \`npx harness scaffold\`.\n- Initialized \`feature_list.json\` (\`schemaVersion: "2.0.0"\`), \`loop-state.md\`, \`session-handoff.md\`, \`evaluations/\`, and \`plans/\`.\n\n**Next session**: Configure \`check\`/\`test\` scripts in \`package.json\`, customize \`docs/\` and \`feature_list.json\`, and run \`npx harness start initial-setup --json\`.\n`,
    "session-handoff.md": `# Session Handoff\n\n## Last Session: ${dateStr}\n\n### What Was Accomplished\n- Scaffolded Antigravity Harness V2 for \`${projectName}\` via \`npx harness scaffold\`.\n\n### What Remains\n- Configure real \`check\` and \`test\` scripts in \`package.json\`, customize \`docs/\` and \`feature_list.json\`, and implement \`initial-setup\`.\n\n### Blockers\n- None.\n\n### Next Steps\n- Run \`bash init.sh\`, \`bash tools/audit-harness.sh .\`, and \`npx harness verify --json\`, then \`npx harness start initial-setup --json\`.\n\n### Loop State\n- Current feature: \`initial-setup\` (Initial Project Setup)\n- Current status (pending/pending-review/pass/failed): \`pending\`\n- Last evaluator verdict: none yet\n- Loop iterations so far: 0\n`,
    "loop-state.md": `# Loop State\n\n> Tracks Maker-Checker loop iterations for \`${projectName}\`.\n\n## Current Feature\n- ID: initial-setup\n- Name: Initial Project Setup\n- Status (pending/pending-review/pass/failed): pending\n- Active Role: generator\n\n## Iteration History\n- No completed iterations yet.\n\n## Next Action\n- Run \`npx harness start initial-setup --json\`, write \`plans/initial-setup.md\`, and enter the Maker-Checker loop.\n`,
    "quality-document.md": `# Quality Document — ${projectName}\n\n> Tracks verified milestones, automated checks, and Maker-Checker evaluations for \`${projectName}\`.\n\n## Baseline Verification\n- **Harness Runtime**: \`antigravity-harness\` V2 (\`npx harness verify --json\`)\n- **Mandatory Local Gates**: \`npm run check\`, \`npm test\`, \`bash init.sh\`, \`bash tools/audit-harness.sh .\`, \`bash tools/ci-verify.sh .\`\n- **CI Enforcement**: \`.github/workflows/harness-ci.yml\` (\`ubuntu-latest\` + \`windows-latest\`, least-privilege \`contents: read\`)\n\n## Verified Feature Score Summary\n| Feature ID | Passing Iteration | Avg Score | Min / Evidence | Evaluation Report |\n|------------|-------------------|-----------|----------------|-------------------|\n| *(pending)* | — | — | — | — |\n`,
    "clean-state-checklist.md": `# Clean State Checklist\n\n> Verify every applicable item before committing or handing off a completed feature.\n\n## Build & Verification\n- [ ] \`npm run check\` and \`npm test\` pass with zero errors\n- [ ] \`bash init.sh\` exits 0 (read-only verification)\n- [ ] \`bash tools/audit-harness.sh .\` exits 0\n- [ ] \`bash tools/ci-verify.sh --static .\` and \`bash tools/ci-verify.sh --state .\` exit 0\n- [ ] \`npx harness verify --json\` reports \`valid: true\`\n\n## Maker-Checker & Scope\n- [ ] Independent Evaluator \`PASS\` report and bound JSON record committed under \`evaluations/\`\n- [ ] \`feature_list.json\` authorized \`status = "pass"\`, \`verifiedBy = "evaluator"\` via \`npx harness gate\`\n- [ ] Transient \`evaluation-request.md\` removed and completed events archived (\`npx harness events --archive --json\`)\n- [ ] \`progress.md\`, \`session-handoff.md\`, \`loop-state.md\`, and \`quality-document.md\` updated (< 200 lines, pure LF)\n- [ ] \`git status\` is clean with zero committed secrets or temporary artifacts\n`,
    "docs/ARCHITECTURE.md": `# Architecture — ${projectName}\n\n> High-level architecture and module boundaries for \`${projectName}\` governed by Antigravity Harness V2.\n\n## Directory Layout\n- Application source code lives in your project directories (e.g. \`src/\`, \`tests/\`), isolated from \`node_modules/antigravity-harness\`.\n- Harness governance files live at root (\`AGENTS.md\`, \`ANTIGRAVITY.md\`, \`feature_list.json\`, \`docs/\`, \`plans/\`, \`evaluations/\`, \`tools/\`, \`.harness/\`).\n\n## Governance Boundaries\n- Lifecycle state, workspace locking, snapshot-bound quality gates, scope checks, and observability run via \`npx harness <command>\`.\n- Keep source modules, tests, shell scripts, and human-facing docs strictly \`< 200\` lines with pure LF endings.\n`,
    "docs/PRODUCT.md": `# Product Specification — ${projectName}\n\n> Scope, core deliverables, and engineering constraints for \`${projectName}\`.\n\n## Overview\n- **Project**: \`${projectName}\`\n- **Delivery Model**: Feature-by-feature execution tracked in \`feature_list.json\` (\`schemaVersion: "2.0.0"\`) with independent Maker-Checker review.\n\n## Engineering Standards\n- Every feature requires an explicit plan (\`plans/<feature-id>.md\`), passing \`npm run check\` / \`npm test\`, and an independent Evaluator \`PASS\` via \`npx harness gate\`.\n- Update this document during \`initial-setup\` with concrete user journeys, requirements, and performance targets.\n`,
    "docs/RELIABILITY.md": `# Reliability & Observability — ${projectName}\n\n> Verification, crash recovery, secret redaction, and CI guarantees for \`${projectName}\`.\n\n## Operational Guarantees\n- **Read-Only Bootstrap**: \`bash init.sh\` verifies repo hygiene and runs mandatory \`check\`/\`test\` without mutating dependencies (\`bash init.sh --setup\` runs lockfile-pinned \`npm ci\`).\n- **Crash Recovery**: Run \`npx harness recover --json\` after interrupted sessions to clear stale locks and reconcile torn state without discarding uncommitted code.\n- **Audit Trail**: Redacted JSONL lifecycle events are recorded under \`.harness/events/\` and archived via \`npx harness events --archive --json\`.\n- **CI Gate**: \`.github/workflows/harness-ci.yml\` independently validates static hygiene, tests, bootstrap, and bound PASS integrity on Linux and Windows.\n`,
    ".github/workflows/harness-ci.yml": buildConsumerWorkflowYml()
  };
}
