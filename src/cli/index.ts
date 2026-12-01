#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCheckerInputPacket,
  detectAntigravityCapabilities
} from "../adapters/antigravity-adapter.js";
import { isExecutionPhase } from "../domain/transitions.js";
import { RuntimeController } from "../runtime/state-machine.js";
import { loadFeatureCatalog } from "../runtime/state-store.js";
import { HarnessError, toErrorPayload } from "../shared/errors.js";
import { computeSourceSnapshot } from "../shared/snapshot-hash.js";

export interface CliResult {
  readonly exitCode: number;
  readonly json: boolean;
  readonly payload: unknown;
}

const USAGE = [
  "Usage: harness <command> [args] [--root <dir>] [--json]",
  "Commands:",
  "  status                              Show runtime state, lock status, and feature counts",
  "  start <feature-id>                  Start a single eligible feature run",
  "  transition <phase> [--reason <txt>] Advance active run to a legal execution phase (maker role)",
  "  submit [--snapshot <hash>]          Bind source snapshot and submit active feature for review",
  "  snapshot                            Compute deterministic SHA-256 hash of workspace sources",
  "  capabilities                        Detect Antigravity/platform delegation capabilities",
  "  handoff                             Build unbiased CheckerInputPacket for awaiting_review run",
  "  gate <evaluation-record.json>       Verify bound evaluation record and apply quality gate verdict",
  "  resume                              Recover stale lock if present and inspect resumable state",
  "  verify                              Validate canonical state integrity and invariants"
].join("\n");

export function runCli(argv: readonly string[], cwd: string = process.cwd()): CliResult {
  let wantJson = argv.includes("--json");
  try {
    const parsed = parseArgs(argv);
    wantJson = parsed.json;
    if (parsed.help || parsed.positionals.length === 0) {
      return { exitCode: 0, json: wantJson, payload: { ok: true, usage: USAGE } };
    }
    const root = parsed.flags.root ? path.resolve(cwd, parsed.flags.root) : cwd;
    const controller = new RuntimeController(root);
    const [command, arg1, ...extra] = parsed.positionals;

    switch (command) {
      case "status":
        assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
        return { exitCode: 0, json: wantJson, payload: { ok: true, data: controller.status() } };
      case "start":
        if (!arg1) {
          throw new HarnessError("ERR_CLI_USAGE", "Missing required argument: <feature-id>");
        }
        assertNoExtraArgs(command, extra);
        return { exitCode: 0, json: wantJson, payload: { ok: true, data: controller.startFeature(arg1) } };
      case "transition":
        if (!arg1 || !isExecutionPhase(arg1)) {
          throw new HarnessError("ERR_CLI_USAGE", `Invalid or missing phase: '${arg1 ?? ""}'`);
        }
        assertNoExtraArgs(command, extra);
        return {
          exitCode: 0,
          json: wantJson,
          payload: { ok: true, data: controller.transitionPhase(arg1, { actor: "maker", reason: parsed.flags.reason }) }
        };
      case "submit":
        assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
        return { exitCode: 0, json: wantJson, payload: { ok: true, data: controller.submitForReview({ snapshotHash: parsed.flags.snapshot }) } };
      case "snapshot":
        assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
        return { exitCode: 0, json: wantJson, payload: { ok: true, data: computeSourceSnapshot(root) } };
      case "capabilities":
        assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
        return { exitCode: 0, json: wantJson, payload: { ok: true, data: detectAntigravityCapabilities() } };
      case "handoff": {
        assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
        const snap = controller.status();
        if (!snap.activeRun || snap.activeRun.phase !== "awaiting_review") {
          throw new HarnessError("ERR_ILLEGAL_TRANSITION", "Handoff requires an active run in 'awaiting_review' phase");
        }
        const feature = loadFeatureCatalog(root).features.find((f) => f.id === snap.activeRun!.featureId);
        if (!feature) {
          throw new HarnessError("ERR_FEATURE_NOT_FOUND", `Feature '${snap.activeRun.featureId}' not found`);
        }
        const planRel = `plans/${feature.id}.md`;
        const planPath = isRegularFile(path.join(root, planRel)) ? planRel : undefined;
        return { exitCode: 0, json: wantJson, payload: { ok: true, data: buildCheckerInputPacket({ run: snap.activeRun, feature, planPath }) } };
      }
      case "gate": {
        if (!arg1) {
          throw new HarnessError("ERR_CLI_USAGE", "Missing required argument: <evaluation-record-path>");
        }
        assertNoExtraArgs(command, extra);
        const applied = controller.applyQualityGate(arg1);
        return { exitCode: applied.outcome.authorized ? 0 : 1, json: wantJson, payload: { ok: applied.outcome.authorized, data: applied } };
      }
      case "resume":
        assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
        return { exitCode: 0, json: wantJson, payload: { ok: true, data: controller.resume() } };
      case "verify": {
        assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
        const result = controller.verify();
        return { exitCode: result.valid ? 0 : 1, json: wantJson, payload: { ok: result.valid, data: result } };
      }
      default:
        throw new HarnessError("ERR_CLI_USAGE", `Unknown command: '${command ?? ""}'`);
    }
  } catch (err) {
    return { exitCode: 1, json: wantJson, payload: toErrorPayload(err) };
  }
}

interface ParsedArgs {
  readonly help: boolean;
  readonly json: boolean;
  readonly positionals: string[];
  readonly flags: Record<string, string>;
}

function assertNoExtraArgs(command: string, extra: readonly string[]): void {
  if (extra.length > 0) {
    throw new HarnessError("ERR_CLI_USAGE", `Unexpected extra argument(s) for '${command}': ${extra.join(" ")}`);
  }
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};
  let help = false;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? "";
    if (token === "-h" || token === "--help") {
      help = true;
    } else if (token === "--json") {
      json = true;
    } else if (token === "--root" || token === "--reason" || token === "--snapshot") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new HarnessError("ERR_CLI_USAGE", `Flag ${token} requires a value`);
      }
      flags[token.slice(2)] = value;
      i += 1;
    } else if (token.startsWith("-")) {
      throw new HarnessError("ERR_CLI_USAGE", `Unknown flag: ${token}`);
    } else {
      positionals.push(token);
    }
  }
  return { help, json, positionals, flags };
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectExecution()) {
  const result = runCli(process.argv.slice(2));
  const out = result.json ? JSON.stringify(result.payload, null, 2) : formatHumanOutput(result.payload);
  if (result.exitCode === 0) {
    process.stdout.write(`${out}\n`);
  } else {
    process.stderr.write(`${out}\n`);
  }
  process.exit(result.exitCode);
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function formatHumanOutput(payload: unknown): string {
  if (payload && typeof payload === "object" && "usage" in payload) {
    return String((payload as { usage: string }).usage);
  }
  return JSON.stringify(payload, null, 2);
}
