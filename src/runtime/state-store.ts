import * as fs from "node:fs";
import * as path from "node:path";
import {
  SCHEMA_VERSION,
  type FeatureCatalog,
  type FeatureRecord,
  type RuntimeState
} from "../domain/types.js";
import { isActorRole, isExecutionPhase, isFeatureStatus } from "../domain/transitions.js";
import { readJsonSync, writeJsonAtomicSync } from "../shared/atomic-fs.js";
import { HarnessError } from "../shared/errors.js";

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

function validateFeatureRecord(value: unknown, seenIds: Set<string>): asserts value is FeatureRecord {
  if (!value || typeof value !== "object") {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Feature entry must be an object");
  }
  const f = value as Record<string, unknown>;
  if (typeof f.id !== "string" || !f.id.trim()) {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Feature entry missing non-empty string 'id'");
  }
  if (seenIds.has(f.id)) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Duplicate feature id: '${f.id}'`);
  }
  seenIds.add(f.id);
  if (typeof f.name !== "string" || !f.name.trim()) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Feature '${f.id}' missing non-empty string 'name'`);
  }
  if (typeof f.status !== "string" || !isFeatureStatus(f.status)) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Feature '${f.id}' has invalid status '${String(f.status)}'`);
  }
  if (f.dependencies !== undefined) {
    if (!Array.isArray(f.dependencies) || !f.dependencies.every((d) => typeof d === "string" && d.trim().length > 0)) {
      throw new HarnessError("ERR_SCHEMA_INVALID", `Feature '${f.id}' dependencies must be a string[]`);
    }
  }
}

function isValidRuntimeState(value: unknown): value is RuntimeState {
  if (!value || typeof value !== "object") {
    return false;
  }
  const v = value as Record<string, unknown>;
  if (v.schemaVersion !== SCHEMA_VERSION || typeof v.updatedAt !== "string" || !Array.isArray(v.completedRuns)) {
    return false;
  }
  if (v.activeRun === null) {
    return true;
  }
  if (typeof v.activeRun !== "object") {
    return false;
  }
  const r = v.activeRun as Record<string, unknown>;
  if (
    typeof r.runId !== "string" ||
    typeof r.featureId !== "string" ||
    typeof r.iteration !== "number" ||
    !Number.isInteger(r.iteration) ||
    r.iteration < 1 ||
    typeof r.iterationId !== "string" ||
    typeof r.ownerRole !== "string" ||
    !isActorRole(r.ownerRole) ||
    typeof r.phase !== "string" ||
    !isExecutionPhase(r.phase) ||
    !Array.isArray(r.history)
  ) {
    return false;
  }
  return isValidRetryBudgets(r.retryBudgets) && isValidOptionalRunFields(r);
}

function isValidRetryBudgets(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  const b = value as Record<string, unknown>;
  const posInt = (x: unknown): boolean => typeof x === "number" && Number.isInteger(x) && x >= 1;
  const nonNegInt = (x: unknown): boolean => typeof x === "number" && Number.isInteger(x) && x >= 0;
  return (
    posInt(b.maxIterations) &&
    posInt(b.maxSelfVerifyRetries) &&
    posInt(b.maxInfraRetries) &&
    nonNegInt(b.selfVerifyAttempts) &&
    nonNegInt(b.infraAttempts)
  );
}

function isValidOptionalRunFields(r: Record<string, unknown>): boolean {
  if (r.checkpoints !== undefined) {
    if (!Array.isArray(r.checkpoints) || !r.checkpoints.every((c) => Boolean(c) && typeof c === "object")) {
      return false;
    }
  }
  if (r.retryHistory !== undefined) {
    if (!Array.isArray(r.retryHistory) || !r.retryHistory.every((e) => Boolean(e) && typeof e === "object")) {
      return false;
    }
  }
  if (r.appliedVerdictKeys !== undefined) {
    if (!Array.isArray(r.appliedVerdictKeys) || !r.appliedVerdictKeys.every((k) => typeof k === "string")) {
      return false;
    }
  }
  if (r.escalationReason !== undefined && r.escalationReason !== null && typeof r.escalationReason !== "string") {
    return false;
  }
  return true;
}
