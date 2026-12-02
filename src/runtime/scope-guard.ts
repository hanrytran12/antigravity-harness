import type { ActiveRunState, ActorRole, FeatureRecord, ScopeExpansionApproval } from "../domain/types.js";
import { HarnessError } from "../shared/errors.js";
import { assertSafeRelativePath } from "../shared/path-guard.js";
import { withWorkspaceLock, type AcquireLockOptions } from "../shared/workspace-lock.js";
import { tryReadContainedPlan } from "./context-planner.js";
import { emitRunEvent, ensureEventLogWritable } from "./event-logger.js";
import { findFeatureOrThrow, requireActiveRun } from "./run-helpers.js";
import {
  assertSafeScopePattern,
  detectChangedFiles,
  extractPlannedFiles,
  matchesGlobPattern
} from "./scope-helpers.js";
import { loadFeatureCatalog, loadRuntimeState, saveRuntimeState } from "./state-store.js";

export { assertSafeScopePattern, detectChangedFiles, matchesGlobPattern };

const HARNESS_BOOKKEEPING_PATTERNS = [
  "feature_list.json",
  "loop-state.md",
  "progress.md",
  "session-handoff.md",
  "clean-state-checklist.md",
  "evaluation-request.md",
  ".harness/**",
  "evaluations/**"
];

export interface ScopeCheckReport {
  readonly ok: boolean;
  readonly inScope: boolean;
  readonly featureId: string;
  readonly hasDeclaredScope: boolean;
  readonly allowedPatterns: string[];
  readonly checkedFiles: string[];
  readonly inScopeFiles: string[];
  readonly violations: string[];
  readonly approvedExpansions: ScopeExpansionApproval[];
}

export function collectAllowedScopePatterns(
  repoRoot: string,
  feature: FeatureRecord,
  activeRun: ActiveRunState | null
): { readonly hasDeclaredScope: boolean; readonly patterns: string[] } {
  const declared: string[] = [];
  for (const g of feature.scopeGlobs ?? []) {
    declared.push(assertSafeScopePattern(g));
  }
  const planContent = tryReadContainedPlan(repoRoot, feature.id);
  if (planContent !== null) {
    for (const pf of extractPlannedFiles(planContent)) {
      declared.push(assertSafeScopePattern(pf));
    }
  }
  const approved: string[] = [];
  for (const exp of activeRun?.approvedScopeExpansions ?? []) {
    if (exp.approvedBy !== "human" && exp.approvedBy !== "evaluator") {
      throw new HarnessError("ERR_SELF_APPROVAL_FORBIDDEN", `Invalid scope approval actor '${String(exp.approvedBy)}'; human or evaluator approval required`);
    }
    if (!Array.isArray(exp.files) || exp.files.length === 0 || !exp.reason.trim() || !Number.isFinite(Date.parse(exp.timestamp))) {
      throw new HarnessError("ERR_SCHEMA_INVALID", "Persisted approvedScopeExpansions entry is malformed or empty");
    }
    for (const f of exp.files) {
      approved.push(assertSafeScopePattern(f));
    }
  }
  const patterns = [
    ...new Set([...HARNESS_BOOKKEEPING_PATTERNS, `plans/${feature.id}.md`, ...declared, ...approved])
  ];
  return { hasDeclaredScope: declared.length > 0 || approved.length > 0, patterns };
}

export function checkFeatureScope(
  repoRoot: string,
  options: { readonly changedFiles?: readonly string[]; readonly featureId?: string } = {}
): ScopeCheckReport {
  const catalog = loadFeatureCatalog(repoRoot);
  const state = loadRuntimeState(repoRoot);
  const targetId = options.featureId ?? state.activeRun?.featureId;
  if (!targetId) {
    throw new HarnessError("ERR_NO_ACTIVE_RUN", "Scope check requires an active run or explicit featureId");
  }
  const feature = findFeatureOrThrow(catalog.features, targetId);
  const activeForFeature = state.activeRun?.featureId === feature.id ? state.activeRun : null;
  const { hasDeclaredScope, patterns } = collectAllowedScopePatterns(repoRoot, feature, activeForFeature);
  const rawFiles = options.changedFiles ?? detectChangedFiles(repoRoot);
  const checkedFiles = [...new Set(rawFiles.map((f) => assertSafeRelativePath(f)))].sort();

  const inScopeFiles: string[] = [];
  const violations: string[] = [];
  for (const file of checkedFiles) {
    if (patterns.some((pat) => matchesGlobPattern(file, pat))) inScopeFiles.push(file);
    else violations.push(file);
  }
  const inScope = violations.length === 0;
  return {
    ok: inScope,
    inScope,
    featureId: feature.id,
    hasDeclaredScope,
    allowedPatterns: patterns,
    checkedFiles,
    inScopeFiles,
    violations,
    approvedExpansions: activeForFeature?.approvedScopeExpansions ?? []
  };
}

export function approveScopeExpansion(
  repoRoot: string,
  files: readonly string[],
  reason: string,
  approvedBy: ActorRole = "human",
  options: { readonly now?: () => number; readonly lockOptions?: AcquireLockOptions } = {}
): ScopeExpansionApproval {
  if (approvedBy !== "human" && approvedBy !== "evaluator") {
    throw new HarnessError("ERR_SELF_APPROVAL_FORBIDDEN", `Role '${approvedBy}' cannot approve scope expansion; human or evaluator approval required`);
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new HarnessError("ERR_CLI_USAGE", "Scope expansion approval requires a non-empty reason");
  }
  if (files.length === 0) {
    throw new HarnessError("ERR_CLI_USAGE", "Scope expansion approval requires at least one file or glob pattern");
  }
  const cleanFiles = [...new Set(files.map((f) => assertSafeScopePattern(f)))];
  const nowFn = options.now ?? Date.now;

  return withWorkspaceLock(repoRoot, { ...options.lockOptions, now: nowFn }, () => {
    const state = loadRuntimeState(repoRoot);
    const active = requireActiveRun(state);
    const nowIso = new Date(nowFn()).toISOString();
    const approval: ScopeExpansionApproval = {
      timestamp: nowIso,
      files: cleanFiles,
      reason: cleanReason,
      approvedBy
    };
    const updated: ActiveRunState = {
      ...active,
      updatedAt: nowIso,
      approvedScopeExpansions: [...(active.approvedScopeExpansions ?? []), approval]
    };
    ensureEventLogWritable(repoRoot, updated.runId);
    saveRuntimeState(repoRoot, { ...state, updatedAt: nowIso, activeRun: updated });
    emitRunEvent(repoRoot, updated, approvedBy, "scope_approved", "ok", {
      timestamp: nowIso, details: { files: cleanFiles, reason: cleanReason }
    });
    return approval;
  });
}
