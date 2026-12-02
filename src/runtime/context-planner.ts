import * as fs from "node:fs";
import * as path from "node:path";
import { SCHEMA_VERSION, type ActiveRunState, type FeatureCatalog, type FeatureRecord, type RuntimeState } from "../domain/types.js";
import { writeJsonAtomicSync } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath, isWithinDirectory } from "../shared/path-guard.js";
import { extractPlannedFiles } from "./scope-helpers.js";
import { loadFeatureCatalog, loadRuntimeState } from "./state-store.js";

export { extractPlannedFiles };

const SAFE_FEATURE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const ESSENTIAL_STARTUP_FILES = ["AGENTS.md", "ANTIGRAVITY.md", "session-handoff.md", "loop-state.md", "feature_list.json"];
const DOC_POINTER_FILES = ["docs/ARCHITECTURE.md", "docs/PRODUCT.md", "docs/RELIABILITY.md"];

export interface PlanningReadinessResult {
  readonly featureId: string;
  readonly planPath: string;
  readonly acceptanceCriteria: string[];
  readonly plannedFiles: string[];
}

export interface BlockedFeatureInfo {
  readonly featureId: string;
  readonly unresolvedDependencies: string[];
}

export interface StartupContextManifest {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly generatedAt: string;
  readonly activeRun: Pick<ActiveRunState, "runId" | "featureId" | "phase" | "iteration" | "iterationId"> | null;
  readonly activeFeatureId: string | null;
  readonly activePlanPath: string | null;
  readonly acceptanceCriteria: string[];
  readonly nextEligibleFeatureId: string | null;
  readonly blockedFeatures: BlockedFeatureInfo[];
  readonly essentialFiles: string[];
  readonly docPointers: string[];
  readonly excludedPatterns: string[];
}

export function getContextManifestPath(repoRoot: string): string {
  return path.join(repoRoot, ".harness", "context-manifest.json");
}

export function assertPlanningReady(repoRoot: string, feature: FeatureRecord): PlanningReadinessResult {
  if (!SAFE_FEATURE_ID_RE.test(feature.id)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Unsafe feature id for plan resolution: '${feature.id}'`);
  }
  const criteria = Array.isArray(feature.acceptanceCriteria)
    ? feature.acceptanceCriteria.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    : [];
  if (criteria.length === 0) {
    throw new HarnessError("ERR_PLAN_REQUIRED", `Feature '${feature.id}' must define non-empty acceptanceCriteria before implementation`, { featureId: feature.id });
  }
  const planRel = assertSafeRelativePath(`plans/${feature.id}.md`, "plans");
  const content = readContainedPlanFile(repoRoot, planRel);
  if (content.trim().length === 0) {
    throw new HarnessError("ERR_PLAN_REQUIRED", `Plan file '${planRel}' must not be empty`, { featureId: feature.id, planPath: planRel });
  }
  return { featureId: feature.id, planPath: planRel, acceptanceCriteria: criteria, plannedFiles: extractPlannedFiles(content) };
}

export function tryReadContainedPlan(repoRoot: string, featureId: string): string | null {
  if (!SAFE_FEATURE_ID_RE.test(featureId)) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Unsafe feature id for plan resolution: '${featureId}'`);
  }
  const planRel = assertSafeRelativePath(`plans/${featureId}.md`, "plans");
  try {
    return readContainedPlanFile(repoRoot, planRel);
  } catch (err) {
    if (err instanceof HarnessError && err.code === "ERR_PLAN_REQUIRED") {
      return null;
    }
    throw err;
  }
}

export function selectNextEligibleFeature(repoRoot: string, catalogOverride?: FeatureCatalog): {
  readonly nextFeature: FeatureRecord | null;
  readonly blocked: BlockedFeatureInfo[];
} {
  const catalog = catalogOverride ?? loadFeatureCatalog(repoRoot);
  const statusMap = new Map(catalog.features.map((f) => [f.id, f.status]));
  let nextFeature: FeatureRecord | null = null;
  const blocked: BlockedFeatureInfo[] = [];

  for (const f of catalog.features) {
    if (f.status !== "pending" && f.status !== "failed") continue;
    const unresolved = (f.dependencies ?? []).filter((dep) => statusMap.get(dep) !== "pass");
    if (unresolved.length > 0) blocked.push({ featureId: f.id, unresolvedDependencies: unresolved });
    else if (!nextFeature) nextFeature = f;
  }
  return { nextFeature, blocked };
}

export function buildStartupContextManifest(
  repoRoot: string,
  options: {
    readonly persist?: boolean;
    readonly now?: () => number;
    readonly catalog?: FeatureCatalog;
    readonly state?: RuntimeState;
  } = {}
): StartupContextManifest {
  const root = path.resolve(repoRoot);
  const catalog = options.catalog ?? loadFeatureCatalog(root);
  const state = options.state ?? loadRuntimeState(root);
  const { nextFeature, blocked } = selectNextEligibleFeature(root, catalog);
  const activeFeature = state.activeRun
    ? catalog.features.find((f) => f.id === state.activeRun!.featureId) ?? null
    : nextFeature;

  let activePlanPath: string | null = null;
  if (activeFeature) {
    const planContent = tryReadContainedPlan(root, activeFeature.id);
    if (planContent !== null && planContent.trim().length > 0) {
      activePlanPath = `plans/${activeFeature.id}.md`;
    }
  }

  const criteria = Array.isArray(activeFeature?.acceptanceCriteria)
    ? activeFeature.acceptanceCriteria.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    : [];
  const nowIso = new Date((options.now ?? Date.now)()).toISOString();
  const manifest: StartupContextManifest = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: nowIso,
    activeRun: state.activeRun
      ? {
          runId: state.activeRun.runId, featureId: state.activeRun.featureId,
          phase: state.activeRun.phase, iteration: state.activeRun.iteration, iterationId: state.activeRun.iterationId
        }
      : null,
    activeFeatureId: activeFeature?.id ?? null,
    activePlanPath,
    acceptanceCriteria: criteria,
    nextEligibleFeatureId: nextFeature?.id ?? null,
    blockedFeatures: blocked,
    essentialFiles: ESSENTIAL_STARTUP_FILES.filter((rel) => isRegularNonSymlinkFile(path.join(root, rel))),
    docPointers: DOC_POINTER_FILES.filter((rel) => isRegularNonSymlinkFile(path.join(root, rel))),
    excludedPatterns: ["evaluations/**", ".harness/archive/**", "plans/<inactive-features>.md"]
  };
  if (options.persist) {
    writeJsonAtomicSync(getContextManifestPath(root), manifest);
  }
  return manifest;
}

function readContainedPlanFile(repoRoot: string, planRel: string): string {
  const rootReal = fs.realpathSync(path.resolve(repoRoot));
  const plansDir = path.join(repoRoot, "plans");
  let plansStat: fs.Stats;
  try { plansStat = fs.lstatSync(plansDir); } catch {
    throw new HarnessError("ERR_PLAN_REQUIRED", `Plans directory missing; expected '${planRel}'`, { planPath: planRel });
  }
  if (plansStat.isSymbolicLink() || !plansStat.isDirectory()) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", "plans/ must be a real directory (symlinks forbidden)");
  }
  const full = path.join(repoRoot, planRel);
  let fileStat: fs.Stats;
  try { fileStat = fs.lstatSync(full); } catch {
    throw new HarnessError("ERR_PLAN_REQUIRED", `Required persistent plan file missing: '${planRel}'`, { planPath: planRel });
  }
  if (fileStat.isSymbolicLink()) throw new HarnessError("ERR_PATH_CONTAINMENT", `Plan file '${planRel}' cannot be a symlink`);
  if (!fileStat.isFile()) throw new HarnessError("ERR_PLAN_REQUIRED", `Plan path '${planRel}' is not a regular file`);
  if (!isWithinDirectory(rootReal, fs.realpathSync(full))) {
    throw new HarnessError("ERR_PATH_CONTAINMENT", `Plan file '${planRel}' escapes repository root`);
  }
  return fs.readFileSync(full, "utf8");
}

function isRegularNonSymlinkFile(fullPath: string): boolean {
  try { const st = fs.lstatSync(fullPath); return st.isFile() && !st.isSymbolicLink(); } catch { return false; }
}
