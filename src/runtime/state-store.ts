import * as fs from "node:fs";
import * as path from "node:path";
import { SCHEMA_VERSION, type FeatureCatalog, type RuntimeState } from "../domain/types.js";
import { readJsonSync, writeJsonAtomicSync } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";
import { isValidRuntimeState, validateFeatureRecord } from "./state-validators.js";

export function getFeatureListPath(repoRoot: string): string {
  return path.join(repoRoot, "feature_list.json");
}

export function getRuntimeStatePath(repoRoot: string): string {
  return path.join(repoRoot, ".harness", "runtime-state.json");
}

export function createIdleRuntimeState(nowIso: string = new Date().toISOString()): RuntimeState {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: nowIso,
    activeRun: null,
    completedRuns: []
  };
}

export function loadFeatureCatalog(repoRoot: string): FeatureCatalog {
  const filePath = getFeatureListPath(repoRoot);
  const raw = readJsonSync<unknown>(filePath);
  if (!raw || typeof raw !== "object") {
    throw new HarnessError("ERR_SCHEMA_INVALID", "feature_list.json must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.project !== "string" || !Array.isArray(obj.features) || obj.features.length === 0) {
    throw new HarnessError(
      "ERR_SCHEMA_INVALID",
      "feature_list.json must contain string 'project' and non-empty 'features' array"
    );
  }
  const seenIds = new Set<string>();
  for (const item of obj.features) {
    validateFeatureRecord(item, seenIds);
  }
  return obj as FeatureCatalog;
}

export function saveFeatureCatalog(repoRoot: string, catalog: FeatureCatalog): void {
  const { schemaVersion: _prevVersion, ...rest } = catalog;
  const upgraded: FeatureCatalog = {
    schemaVersion: SCHEMA_VERSION,
    ...rest
  };
  writeJsonAtomicSync(getFeatureListPath(repoRoot), upgraded);
}

export function loadRuntimeState(repoRoot: string): RuntimeState {
  const statePath = getRuntimeStatePath(repoRoot);
  if (!fs.existsSync(statePath)) {
    return createIdleRuntimeState();
  }
  const raw = readJsonSync<unknown>(statePath);
  if (!isValidRuntimeState(raw)) {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Invalid .harness/runtime-state.json schema", {
      statePath
    });
  }
  return raw;
}

export function saveRuntimeState(repoRoot: string, state: RuntimeState): void {
  writeJsonAtomicSync(getRuntimeStatePath(repoRoot), state);
}
