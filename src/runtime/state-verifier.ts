import * as fs from "node:fs";
import * as path from "node:path";
import type {
  FeatureCatalog,
  FeatureStatus,
  RuntimeState,
  StateVerificationIssue,
  StateVerificationResult
} from "../domain/types.js";
import { inspectWorkspaceLock, type LockCheckOptions } from "../shared/workspace-lock.js";
import { loadFeatureCatalog, loadRuntimeState } from "./state-store.js";

export function verifyStateIntegrity(
  repoRoot: string,
  lockOptions: LockCheckOptions = {}
): StateVerificationResult {
  const issues: StateVerificationIssue[] = [];
  const counts: Record<FeatureStatus, number> = {
    pending: 0,
    "pending-review": 0,
    failed: 0,
    pass: 0
  };

  let catalog: FeatureCatalog | null = null;
  try {
    catalog = loadFeatureCatalog(repoRoot);
  } catch (err) {
    issues.push({
      code: "ERR_SCHEMA_INVALID",
      message: err instanceof Error ? err.message : String(err)
    });
  }

  let runtime: RuntimeState | null = null;
  try {
    runtime = loadRuntimeState(repoRoot);
  } catch (err) {
    issues.push({
      code: "ERR_SCHEMA_INVALID",
      message: err instanceof Error ? err.message : String(err)
    });
  }

  if (catalog) {
    verifyCatalogEntries(repoRoot, catalog, counts, issues);
  }
  if (catalog && runtime?.activeRun) {
    verifyActiveRunConsistency(catalog, runtime, issues);
  }

  const lock = inspectWorkspaceLock(repoRoot, lockOptions);
  if (lock.present && lock.stale) {
    issues.push({
      code: lock.corrupt ? "ERR_LOCK_CORRUPT" : "ERR_LOCK_HELD",
      message: `Stale workspace lock detected (${lock.reason ?? "unknown"}); run resume to recover`
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    activeFeatureId: runtime?.activeRun?.featureId ?? null,
    activePhase: runtime?.activeRun?.phase ?? "idle",
    featureCounts: counts
  };
}

export function isSafeRelativeFilePath(relPath: string): boolean {
  const trimmed = relPath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes(":")) {
    return false;
  }
  if (path.isAbsolute(trimmed)) {
    return false;
  }
  return !trimmed.split("/").some((seg) => seg === ".." || seg === ".");
}

function verifyCatalogEntries(
  repoRoot: string,
  catalog: FeatureCatalog,
  counts: Record<FeatureStatus, number>,
  issues: StateVerificationIssue[]
): void {
  for (const f of catalog.features) {
    counts[f.status] += 1;
    if (f.status !== "pass") {
      continue;
    }
    if (f.verifiedBy !== "evaluator") {
      issues.push({
        code: "ERR_SELF_APPROVAL_FORBIDDEN",
        message: `Passed feature '${f.id}' missing verifiedBy='evaluator'`
      });
    }
    if (typeof f.evidencePath !== "string" || !isSafeRelativeFilePath(f.evidencePath)) {
      issues.push({
        code: "ERR_PATH_CONTAINMENT",
        message: `Passed feature '${f.id}' has missing or unsafe evidencePath`
      });
    } else {
      const full = path.join(repoRoot, f.evidencePath.trim());
      const existsAsFile = fs.existsSync(full) && fs.statSync(full).isFile();
      if (!existsAsFile) {
        issues.push({
          code: "ERR_QUALITY_GATE_FAILED",
          message: `Passed feature '${f.id}' evidencePath is not an existing file: ${f.evidencePath}`
        });
      }
    }
  }
  if (counts["pending-review"] > 1) {
    issues.push({
      code: "ERR_CONCURRENT_FEATURE",
      message: `Found ${counts["pending-review"]} features in 'pending-review'; max allowed is 1`
    });
  }
}

function verifyActiveRunConsistency(
  catalog: FeatureCatalog,
  runtime: RuntimeState,
  issues: StateVerificationIssue[]
): void {
  const active = runtime.activeRun;
  if (!active) {
    return;
  }
  const feat = catalog.features.find((f) => f.id === active.featureId);
  if (!feat) {
    issues.push({
      code: "ERR_STATE_INCONSISTENT",
      message: `Active run references unknown feature '${active.featureId}'`
    });
    return;
  }
  if (
    (active.phase === "awaiting_review" || active.phase === "under_review") &&
    feat.status !== "pending-review"
  ) {
    issues.push({
      code: "ERR_STATE_INCONSISTENT",
      message: `Active run is in '${active.phase}' but feature '${feat.id}' status is '${feat.status}'`
    });
  }
}
