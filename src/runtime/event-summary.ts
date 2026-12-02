import type { ExecutionPhase } from "../domain/types.js";
import { listEventRuns, readRunEvents, type RuntimeEvent } from "./event-logger.js";
import { loadRuntimeState } from "./state-store.js";

export interface RunTimelineSummary {
  readonly runId: string;
  readonly featureId: string | null;
  readonly eventCount: number;
  readonly startedAt: string | null;
  readonly lastEventAt: string | null;
  readonly durationMs: number | null;
  readonly latestPhase: ExecutionPhase | null;
  readonly finalOutcome: string | null;
  readonly iterationsObserved: number[];
  readonly retryCount: number;
  readonly recoveryCount: number;
  readonly escalationCount: number;
  readonly commandCount: number;
  readonly evidenceRefs: string[];
  readonly events: RuntimeEvent[];
}

export interface ObservabilitySummary {
  readonly activeRunId: string | null;
  readonly activeEventRuns: string[];
  readonly archivedEventRuns: string[];
  readonly timeline: RunTimelineSummary | null;
  readonly trustNote: string;
}

const TRUST_NOTE =
  "Local .harness/events/*.jsonl files are append-only operational audit logs redacted before persistence; under shared local filesystem access they are not cryptographically tamper-proof.";

export function reconstructRunTimeline(repoRoot: string, runId: string): RunTimelineSummary {
  const events = readRunEvents(repoRoot, runId);
  if (events.length === 0) {
    return {
      runId,
      featureId: null,
      eventCount: 0,
      startedAt: null,
      lastEventAt: null,
      durationMs: null,
      latestPhase: null,
      finalOutcome: null,
      iterationsObserved: [],
      retryCount: 0,
      recoveryCount: 0,
      escalationCount: 0,
      commandCount: 0,
      evidenceRefs: [],
      events: []
    };
  }
  const first = events[0]!;
  const last = events[events.length - 1]!;
  const startMs = Date.parse(first.timestamp);
  const endMs = Date.parse(last.timestamp);
  const durationMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : null;
  const iterations = [...new Set(events.map((e) => e.iteration))].sort((a, b) => a - b);
  const evidenceRefs = [...new Set(events.map((e) => e.evidenceRef).filter((r): r is string => Boolean(r)))];

  return {
    runId,
    featureId: first.featureId,
    eventCount: events.length,
    startedAt: first.timestamp,
    lastEventAt: last.timestamp,
    durationMs,
    latestPhase: last.phase,
    finalOutcome: last.outcome,
    iterationsObserved: iterations,
    retryCount: events.filter((e) => e.eventType === "retry_recorded").length,
    recoveryCount: events.filter((e) => e.eventType === "recovery_action").length,
    escalationCount: events.filter((e) => e.eventType === "escalation").length,
    commandCount: events.filter((e) => e.eventType === "command_executed" || Boolean(e.command)).length,
    evidenceRefs,
    events
  };
}

export function buildObservabilitySummary(repoRoot: string, requestedRunId?: string): ObservabilitySummary {
  const state = loadRuntimeState(repoRoot);
  const runs = listEventRuns(repoRoot);
  const activeRunId = state.activeRun?.runId ?? null;
  const targetRunId =
    requestedRunId !== undefined
      ? requestedRunId
      : activeRunId ??
        runs.active[runs.active.length - 1] ??
        runs.archived[runs.archived.length - 1] ??
        null;

  return {
    activeRunId,
    activeEventRuns: runs.active,
    archivedEventRuns: runs.archived,
    timeline: targetRunId !== null ? reconstructRunTimeline(repoRoot, targetRunId) : null,
    trustNote: TRUST_NOTE
  };
}
