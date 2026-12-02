import { SCHEMA_VERSION, type FeatureRecord, type RuntimeState } from "../domain/types.js";
import { isActorRole, isExecutionPhase, isFeatureStatus } from "../domain/transitions.js";
import { HarnessError } from "../shared/errors.js";

export function validateFeatureRecord(value: unknown, seenIds: Set<string>): asserts value is FeatureRecord {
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
  assertOptionalNonEmptyStringArray(f.dependencies, `Feature '${f.id}' dependencies`);
  assertOptionalNonEmptyStringArray(f.acceptanceCriteria, `Feature '${f.id}' acceptanceCriteria`);
  assertOptionalNonEmptyStringArray(f.scopeGlobs, `Feature '${f.id}' scopeGlobs`);
}

function assertOptionalNonEmptyStringArray(value: unknown, label: string): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || !value.every((s) => typeof s === "string" && s.trim().length > 0)) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `${label} must be a non-empty string[]`);
  }
}

export function isValidRuntimeState(value: unknown): value is RuntimeState {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (v.schemaVersion !== SCHEMA_VERSION || typeof v.updatedAt !== "string" || !Array.isArray(v.completedRuns)) {
    return false;
  }
  if (v.activeRun === null) return true;
  if (typeof v.activeRun !== "object") return false;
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
  if (!value || typeof value !== "object") return false;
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
    if (!Array.isArray(r.checkpoints) || !r.checkpoints.every((c) => Boolean(c) && typeof c === "object")) return false;
  }
  if (r.retryHistory !== undefined) {
    if (!Array.isArray(r.retryHistory) || !r.retryHistory.every((e) => Boolean(e) && typeof e === "object")) return false;
  }
  if (r.appliedVerdictKeys !== undefined) {
    if (!Array.isArray(r.appliedVerdictKeys) || !r.appliedVerdictKeys.every((k) => typeof k === "string")) return false;
  }
  if (r.approvedScopeExpansions !== undefined) {
    if (!Array.isArray(r.approvedScopeExpansions) || !r.approvedScopeExpansions.every(isValidScopeApproval)) {
      return false;
    }
  }
  if (r.escalationReason !== undefined && r.escalationReason !== null && typeof r.escalationReason !== "string") {
    return false;
  }
  return true;
}

function isValidScopeApproval(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") return false;
  const o = entry as Record<string, unknown>;
  if (!Array.isArray(o.files) || o.files.length === 0) return false;
  if (!o.files.every((f) => typeof f === "string" && f.trim().length > 0 && f === f.trim())) return false;
  if (typeof o.reason !== "string" || o.reason.trim().length === 0) return false;
  if (typeof o.timestamp !== "string" || !Number.isFinite(Date.parse(o.timestamp))) return false;
  return o.approvedBy === "human" || o.approvedBy === "evaluator";
}
