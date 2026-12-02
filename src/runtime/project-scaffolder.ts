import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { writeTextAtomicSync } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath } from "../shared/path-guard.js";
import {
  collectConsumerWarnings,
  mergeGitignore,
  normalizeLf,
  resolveProjectName,
  validateContainedScaffoldTarget,
  validateTargetRootBeforeCreate
} from "./scaffold-helpers.js";
import {
  adaptHarnessDocForConsumer,
  buildConsumerTemplates,
  buildScaffoldFeatureCatalog
} from "./scaffold-templates.js";

const DEFAULT_PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export interface ScaffoldOptions {
  readonly projectName?: string;
  readonly force?: boolean;
  readonly packageRoot?: string;
  readonly now?: () => number;
}

export interface ScaffoldResult {
  readonly targetDir: string;
  readonly projectName: string;
  readonly force: boolean;
  readonly created: string[];
  readonly updated: string[];
  readonly skipped: string[];
  readonly warnings: string[];
  readonly nextSteps: string[];
}

interface PlannedFile {
  readonly relPath: string;
  readonly content: string;
  readonly executable?: boolean;
}

const VERBATIM_ASSETS: ReadonlyArray<{ readonly relPath: string; readonly executable?: boolean }> = [
  { relPath: "init.sh", executable: true },
  { relPath: "tools/audit-harness.sh", executable: true },
  { relPath: "tools/ci-verify.sh", executable: true },
  { relPath: ".gitattributes" },
  { relPath: "evaluator-rubric.md" },
  { relPath: "skills/harness-creator/SKILL.md" }
];
const ADAPTED_DOCS: readonly string[] = ["AGENTS.md", "ANTIGRAVITY.md", "maker-prompt.md", "checker-prompt.md"];

export function scaffoldHarnessProject(targetDir: string, options: ScaffoldOptions = {}): ScaffoldResult {
  if (!targetDir || !targetDir.trim()) {
    throw new HarnessError("ERR_CLI_USAGE", "Scaffold target directory cannot be empty");
  }
  const force = options.force === true;
  const packageRoot = path.resolve(options.packageRoot ?? DEFAULT_PACKAGE_ROOT);
  const resolvedTarget = path.resolve(targetDir);
  validateTargetRootBeforeCreate(resolvedTarget);

  const projectName = resolveProjectName(resolvedTarget, options.projectName);
  const dateStr = new Date((options.now ?? Date.now)()).toISOString().slice(0, 10);
  const planned = buildPlannedFiles(packageRoot, projectName, dateStr);
  if (fs.existsSync(resolvedTarget)) {
    const targetReal = fs.realpathSync(resolvedTarget);
    for (const rel of [...planned.map((p) => p.relPath), ".gitignore"]) {
      validateContainedScaffoldTarget(targetReal, rel);
    }
  }

  fs.mkdirSync(resolvedTarget, { recursive: true });
  const targetReal = fs.realpathSync(resolvedTarget);
  const created: string[] = [];
  const updated: string[] = [];
  const skipped: string[] = [];

  for (const item of planned) {
    validateContainedScaffoldTarget(targetReal, item.relPath);
    const fullPath = path.join(targetReal, ...item.relPath.split("/"));
    const existed = fs.existsSync(fullPath);
    if (existed && !force) {
      skipped.push(item.relPath);
      continue;
    }
    writeTextAtomicSync(fullPath, item.content);
    if (item.executable && process.platform !== "win32") fs.chmodSync(fullPath, 0o755);
    (existed ? updated : created).push(item.relPath);
  }

  const gitignoreOutcome = mergeGitignore(targetReal);
  (gitignoreOutcome === "created" ? created : gitignoreOutcome === "updated" ? updated : skipped).push(".gitignore");

  return {
    targetDir: targetReal,
    projectName,
    force,
    created,
    updated,
    skipped,
    warnings: collectConsumerWarnings(targetReal),
    nextSteps: [
      "Configure real 'check' and 'test' scripts in package.json (if not already present)",
      "Customize docs/PRODUCT.md, docs/ARCHITECTURE.md, and feature_list.json for your project",
      "On Windows, stage scripts as executable before pushing to Linux CI: git update-index --chmod=+x init.sh tools/audit-harness.sh tools/ci-verify.sh",
      "Run: bash init.sh && bash tools/audit-harness.sh . && npx harness verify --json",
      "Start your first feature: npx harness start initial-setup --json"
    ]
  };
}

function buildPlannedFiles(packageRoot: string, projectName: string, dateStr: string): PlannedFile[] {
  const files: PlannedFile[] = VERBATIM_ASSETS.map((a) => ({
    relPath: a.relPath,
    content: normalizeLf(readPackageTemplate(packageRoot, a.relPath)),
    executable: a.executable
  }));
  for (const relPath of ADAPTED_DOCS) {
    files.push({ relPath, content: adaptHarnessDocForConsumer(relPath, readPackageTemplate(packageRoot, relPath)) });
  }
  files.push({
    relPath: "feature_list.json",
    content: `${JSON.stringify(buildScaffoldFeatureCatalog(projectName), null, 2)}\n`
  });
  for (const [relPath, content] of Object.entries(buildConsumerTemplates(projectName, dateStr))) {
    files.push({ relPath, content: normalizeLf(content) });
  }
  files.push({ relPath: "evaluations/.gitkeep", content: "" }, { relPath: "plans/.gitkeep", content: "" });
  return files;
}

function readPackageTemplate(packageRoot: string, relPath: string): string {
  const safe = assertSafeRelativePath(relPath);
  const full = path.join(packageRoot, ...safe.split("/"));
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw new HarnessError("ERR_STATE_INCONSISTENT", `Missing harness scaffold template asset: ${safe}`, {
      packageRoot,
      relPath: safe
    });
  }
  return fs.readFileSync(full, "utf8");
}
