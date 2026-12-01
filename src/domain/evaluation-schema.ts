import { HarnessError } from "../shared/errors.js";
import { SCHEMA_VERSION } from "./types.js";

export type CommandStatus = "PASS" | "FAIL" | "SKIP" | "NA";

export interface EvaluationCommandResult {
  readonly command: string;
  readonly exitCode: number;
  readonly status: CommandStatus;
  readonly mandatory: boolean;
  readonly summary: string;
}

export interface RubricScores {
  readonly buildCompile: number;
  readonly harnessCompleteness: number;
  readonly documentationQuality: number;
  readonly stateManagement: number;
  readonly verificationMechanisms: number;
  readonly scopeControl: number;
  readonly sessionLifecycle: number;
  readonly makerCheckerLoop: number;
  readonly evidenceQuality: number;
}

export interface EvaluationRecord {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly featureId: string;
  readonly runId: string;
  readonly iteration: number;
  readonly iterationId: string;
  readonly evaluatedAt: string;
  readonly evaluatedBy: string;
  readonly verdict: "PASS" | "FAIL";
  readonly snapshotHash: string;
  readonly gitHead?: string | null;
  readonly reportPath: string;
  readonly evidenceQuality: "SPECIFIC" | "VAGUE";
  readonly rubricScores: RubricScores;
  readonly commands: EvaluationCommandResult[];
  readonly automaticFailReasons: string[];
  readonly issues: {
    readonly blocking: string[];
    readonly nonBlocking: string[];
  };
}

const RUBRIC_KEYS: ReadonlyArray<keyof RubricScores> = [
  "buildCompile",
  "harnessCompleteness",
  "documentationQuality",
  "stateManagement",
  "verificationMechanisms",
  "scopeControl",
  "sessionLifecycle",
  "makerCheckerLoop",
  "evidenceQuality"
];

const VALID_CMD_STATUSES: ReadonlySet<CommandStatus> = new Set(["PASS", "FAIL", "SKIP", "NA"]);

export function computeRubricStats(scores: RubricScores): {
  readonly average: number;
  readonly minScore: number;
  readonly evidenceScore: number;
} {
  const vals = RUBRIC_KEYS.map((k) => scores[k]);
  const sum = vals.reduce((acc, v) => acc + v, 0);
  return {
    average: Number((sum / vals.length).toFixed(2)),
    minScore: Math.min(...vals),
    evidenceScore: scores.evidenceQuality
  };
}

export function validateEvaluationRecordSchema(raw: unknown): EvaluationRecord {
  if (!raw || typeof raw !== "object") {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record must be a JSON object");
  }
  const r = raw as Record<string, unknown>;
  if (r.schemaVersion !== SCHEMA_VERSION) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Expected schemaVersion '${SCHEMA_VERSION}'`);
  }
  requireNonEmptyString(r.featureId, "featureId");
  requireNonEmptyString(r.runId, "runId");
  requireNonEmptyString(r.iterationId, "iterationId");
  requireNonEmptyString(r.evaluatedAt, "evaluatedAt");
  if (!Number.isFinite(Date.parse(String(r.evaluatedAt)))) {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record 'evaluatedAt' must be a valid timestamp");
  }
  requireNonEmptyString(r.evaluatedBy, "evaluatedBy");
  requireNonEmptyString(r.snapshotHash, "snapshotHash");
  requireNonEmptyString(r.reportPath, "reportPath");
  if (r.gitHead !== undefined && r.gitHead !== null && (typeof r.gitHead !== "string" || !r.gitHead.trim())) {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record 'gitHead' must be string, null, or undefined");
  }
  if (typeof r.iteration !== "number" || !Number.isInteger(r.iteration) || r.iteration < 1) {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record 'iteration' must be integer >= 1");
  }
  if (r.verdict !== "PASS" && r.verdict !== "FAIL") {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record 'verdict' must be 'PASS' or 'FAIL'");
  }
  if (r.evidenceQuality !== "SPECIFIC" && r.evidenceQuality !== "VAGUE") {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record 'evidenceQuality' must be 'SPECIFIC' or 'VAGUE'");
  }
  validateRubricScores(r.rubricScores);
  validateCommands(r.commands);
  validateStringArray(r.automaticFailReasons, "automaticFailReasons");
  if (!r.issues || typeof r.issues !== "object") {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record missing 'issues' object");
  }
  const issues = r.issues as Record<string, unknown>;
  validateStringArray(issues.blocking, "issues.blocking");
  validateStringArray(issues.nonBlocking, "issues.nonBlocking");
  return r as unknown as EvaluationRecord;
}

function requireNonEmptyString(val: unknown, field: string): void {
  if (typeof val !== "string" || !val.trim()) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Evaluation record field '${field}' must be a non-empty string`);
  }
}

function validateStringArray(val: unknown, field: string): void {
  if (!Array.isArray(val) || !val.every((item) => typeof item === "string")) {
    throw new HarnessError("ERR_SCHEMA_INVALID", `Evaluation record field '${field}' must be a string[]`);
  }
}

function validateRubricScores(val: unknown): void {
  if (!val || typeof val !== "object") {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record missing 'rubricScores'");
  }
  const scores = val as Record<string, unknown>;
  for (const key of RUBRIC_KEYS) {
    const score = scores[key];
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) {
      throw new HarnessError("ERR_SCHEMA_INVALID", `Rubric score '${key}' must be an integer 1..5`);
    }
  }
}

function validateCommands(val: unknown): void {
  if (!Array.isArray(val)) {
    throw new HarnessError("ERR_SCHEMA_INVALID", "Evaluation record 'commands' must be an array");
  }
  for (const item of val) {
    if (!item || typeof item !== "object") {
      throw new HarnessError("ERR_SCHEMA_INVALID", "Command entry must be an object");
    }
    const c = item as Record<string, unknown>;
    requireNonEmptyString(c.command, "commands[].command");
    requireNonEmptyString(c.summary, "commands[].summary");
    if (typeof c.exitCode !== "number" || !Number.isInteger(c.exitCode)) {
      throw new HarnessError("ERR_SCHEMA_INVALID", "Command entry 'exitCode' must be an integer");
    }
    if (typeof c.status !== "string" || !VALID_CMD_STATUSES.has(c.status as CommandStatus)) {
      throw new HarnessError("ERR_SCHEMA_INVALID", `Invalid command status '${String(c.status)}'`);
    }
    if (typeof c.mandatory !== "boolean") {
      throw new HarnessError("ERR_SCHEMA_INVALID", "Command entry 'mandatory' must be boolean");
    }
  }
}
