import {
  ALLOWED_PHASE_TRANSITIONS,
  assertLegalFeatureStatusTransition,
  assertLegalPhaseTransition
} from "../domain/transitions.js";
import {
  SCHEMA_VERSION,
  type ActiveRunState,
  type ActorRole,
  type ExecutionPhase,
  type RetryBudgetOptions,
  type RuntimeState,
  type StateVerificationResult
} from "../domain/types.js";
import { HarnessError } from "../shared/errors.js";
import { computeSourceSnapshot } from "../shared/snapshot-hash.js";
import {
  inspectWorkspaceLock,
  withWorkspaceLock,
  type AcquireLockOptions,
  type LockCheckOptions,
  type LockInspection
} from "../shared/workspace-lock.js";
import { buildStartupContextManifest, assertPlanningReady } from "./context-planner.js";
import { applyQualityGateVerdict, type ApplyGateResult } from "./gate-applier.js";
import {
  assertDependenciesSatisfied,
  assertNoConcurrentRun,
  buildSubmittedRun,
  buildTransitionedRun,
  createInitialRun,
  findFeatureOrThrow,
  requireActiveRun
} from "./run-helpers.js";
import { loadFeatureCatalog, loadRuntimeState, saveFeatureCatalog, saveRuntimeState } from "./state-store.js";
import { verifyStateIntegrity } from "./state-verifier.js";

export interface ControllerOptions {
  readonly now?: () => number;
  readonly lockOptions?: AcquireLockOptions;
}

export interface StatusSnapshot {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly activeRun: ActiveRunState | null;
  readonly allowedNextPhases: ExecutionPhase[];
  readonly lock: LockInspection;
  readonly verification: StateVerificationResult;
}

export interface ResumeResult {
  readonly resumed: boolean;
  readonly recoveredStaleLock: boolean;
  readonly activeRun: ActiveRunState | null;
  readonly allowedNextPhases: ExecutionPhase[];
  readonly verification: StateVerificationResult;
}

export class RuntimeController {
  private readonly repoRoot: string;
  private readonly now: () => number;
  private readonly lockOptions: AcquireLockOptions;

  public constructor(repoRoot: string, options: ControllerOptions = {}) {
    this.repoRoot = repoRoot;
    this.now = options.now ?? Date.now;
    this.lockOptions = options.lockOptions ?? {};
  }

  private checkOptions(): LockCheckOptions {
    return { now: this.now, pidChecker: this.lockOptions.pidChecker, corruptGraceMs: this.lockOptions.corruptGraceMs };
  }

  public status(): StatusSnapshot {
    const state = loadRuntimeState(this.repoRoot);
    const phase = state.activeRun?.phase ?? "idle";
    const opts = this.checkOptions();
    return {
      schemaVersion: SCHEMA_VERSION,
      activeRun: state.activeRun,
      allowedNextPhases: [...ALLOWED_PHASE_TRANSITIONS[phase]],
      lock: inspectWorkspaceLock(this.repoRoot, opts),
      verification: verifyStateIntegrity(this.repoRoot, opts)
    };
  }

  public verify(): StateVerificationResult {
    return verifyStateIntegrity(this.repoRoot, this.checkOptions());
  }

  public startFeature(featureId: string, budgets: number | RetryBudgetOptions = 3): ActiveRunState {
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, featureId, now: this.now }, () => {
      const catalog = loadFeatureCatalog(this.repoRoot);
      const state = loadRuntimeState(this.repoRoot);
      assertNoConcurrentRun(state, catalog.features, featureId);
      const feature = findFeatureOrThrow(catalog.features, featureId);
      if (feature.status !== "pending" && feature.status !== "failed") {
        throw new HarnessError("ERR_FEATURE_NOT_ELIGIBLE", `Feature '${featureId}' status '${feature.status}' cannot be started`, {
          featureId,
          status: feature.status
        });
      }
      assertDependenciesSatisfied(feature, catalog.features);
      const nowIso = new Date(this.now()).toISOString();
      const activeRun = createInitialRun(feature, nowIso, budgets);
      feature.lastRunId = activeRun.runId;
      const nextState: RuntimeState = { ...state, updatedAt: nowIso, activeRun };
      // Validate plan containment & build manifest BEFORE persisting any state files
      buildStartupContextManifest(this.repoRoot, { persist: false, catalog, state: nextState, now: this.now });
      saveFeatureCatalog(this.repoRoot, catalog);
      saveRuntimeState(this.repoRoot, nextState);
      buildStartupContextManifest(this.repoRoot, { persist: true, catalog, state: nextState, now: this.now });
      return activeRun;
    });
  }

  public transitionPhase(
    targetPhase: ExecutionPhase,
    options: { readonly actor?: ActorRole; readonly reason?: string } = {}
  ): ActiveRunState {
    const actor: ActorRole = options.actor ?? "maker";
    const reason = options.reason ?? `transition to ${targetPhase}`;
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, () => {
      const state = loadRuntimeState(this.repoRoot);
      const active = requireActiveRun(state);
      assertLegalPhaseTransition(active.phase, targetPhase, actor);
      if ((active.phase === "planning" || active.phase === "retrying") && targetPhase === "implementing") {
        assertPlanningReady(this.repoRoot, findFeatureOrThrow(loadFeatureCatalog(this.repoRoot).features, active.featureId));
      }
      if (targetPhase === "idle") {
        const feat = findFeatureOrThrow(loadFeatureCatalog(this.repoRoot).features, active.featureId);
        if (feat.status === "pending-review") {
          throw new HarnessError("ERR_STATE_INCONSISTENT", `Cannot reset to idle while '${feat.id}' is 'pending-review'`);
        }
      }
      const nowIso = new Date(this.now()).toISOString();
      const updated = buildTransitionedRun(active, targetPhase, actor, reason, nowIso);
      const nextState: RuntimeState =
        targetPhase === "idle" ? { ...state, updatedAt: nowIso, activeRun: null } : { ...state, updatedAt: nowIso, activeRun: updated };
      saveRuntimeState(this.repoRoot, nextState);
      return updated;
    });
  }

  public submitForReview(options: { readonly snapshotHash?: string; readonly evidence?: unknown } = {}): ActiveRunState {
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, () => {
      const catalog = loadFeatureCatalog(this.repoRoot);
      const state = loadRuntimeState(this.repoRoot);
      const active = requireActiveRun(state);
      const feature = findFeatureOrThrow(catalog.features, active.featureId);
      if (active.phase !== "self_verifying" && active.phase !== "checkpointed") {
        throw new HarnessError("ERR_ILLEGAL_TRANSITION", `Cannot submit from phase '${active.phase}'`, { phase: active.phase });
      }
      assertLegalFeatureStatusTransition(feature.status, "pending-review", "maker");

      const nowIso = new Date(this.now()).toISOString();
      const snapshotHash = options.snapshotHash ?? computeSourceSnapshot(this.repoRoot).snapshotHash;
      const updatedRun = buildSubmittedRun(active, nowIso, snapshotHash);
      feature.status = "pending-review";
      feature.testedAt = nowIso;
      feature.loopIterations = active.iteration;
      feature.lastRunId = active.runId;
      feature.snapshotHash = snapshotHash;
      if (options.evidence !== undefined) {
        feature.evidence = options.evidence;
      }
      saveFeatureCatalog(this.repoRoot, catalog);
      saveRuntimeState(this.repoRoot, { ...state, updatedAt: nowIso, activeRun: updatedRun });
      return updatedRun;
    });
  }

  public applyQualityGate(
    recordRelativePath: string,
    options: { readonly checkLiveSnapshot?: boolean } = {}
  ): ApplyGateResult {
    return withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, () => {
      const nowIso = new Date(this.now()).toISOString();
      return applyQualityGateVerdict(this.repoRoot, recordRelativePath, nowIso, options);
    });
  }

  public resume(): ResumeResult {
    const recovered = withWorkspaceLock(this.repoRoot, { ...this.lockOptions, now: this.now }, (_lock, stale) => {
      const state = loadRuntimeState(this.repoRoot);
      return { state, recoveredStaleLock: stale };
    });
    const phase = recovered.state.activeRun?.phase ?? "idle";
    return {
      resumed: recovered.state.activeRun !== null,
      recoveredStaleLock: recovered.recoveredStaleLock,
      activeRun: recovered.state.activeRun,
      allowedNextPhases: [...ALLOWED_PHASE_TRANSITIONS[phase]],
      verification: verifyStateIntegrity(this.repoRoot, this.checkOptions())
    };
  }
}
