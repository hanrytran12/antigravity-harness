export type HarnessErrorCode =
  | "ERR_ILLEGAL_TRANSITION"
  | "ERR_DIRECT_PASS_FORBIDDEN"
  | "ERR_SELF_APPROVAL_FORBIDDEN"
  | "ERR_FEATURE_NOT_FOUND"
  | "ERR_FEATURE_NOT_ELIGIBLE"
  | "ERR_CONCURRENT_FEATURE"
  | "ERR_DEPENDENCY_UNRESOLVED"
  | "ERR_NO_ACTIVE_RUN"
  | "ERR_LOCK_HELD"
  | "ERR_LOCK_NOT_OWNED"
  | "ERR_LOCK_CORRUPT"
  | "ERR_SCHEMA_INVALID"
  | "ERR_STATE_INCONSISTENT"
  | "ERR_IO_ATOMIC_WRITE"
  | "ERR_QUALITY_GATE_FAILED"
  | "ERR_PATH_CONTAINMENT"
  | "ERR_SNAPSHOT_STALE"
  | "ERR_RETRY_BUDGET_EXHAUSTED"
  | "ERR_TIMEOUT"
  | "ERR_ADAPTER_UNAVAILABLE"
  | "ERR_SCOPE_VIOLATION"
  | "ERR_PLAN_REQUIRED"
  | "ERR_CLI_USAGE";

export interface HarnessErrorPayload {
  readonly ok: false;
  readonly code: HarnessErrorCode;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export class HarnessError extends Error {
  public readonly code: HarnessErrorCode;
  public readonly details?: Record<string, unknown>;

  public constructor(
    code: HarnessErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "HarnessError";
    this.code = code;
    this.details = details;
  }

  public toPayload(): HarnessErrorPayload {
    return this.details === undefined
      ? { ok: false, code: this.code, message: this.message }
      : { ok: false, code: this.code, message: this.message, details: this.details };
  }
}

export function isHarnessError(value: unknown): value is HarnessError {
  return value instanceof HarnessError;
}

export function toErrorPayload(error: unknown): HarnessErrorPayload {
  if (isHarnessError(error)) {
    return error.toPayload();
  }
  const msg = error instanceof Error ? error.message : String(error);
  return { ok: false, code: "ERR_STATE_INCONSISTENT", message: msg };
}
