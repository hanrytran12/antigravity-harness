#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { HarnessError, toErrorPayload } from "../shared/errors.js";
import { dispatchCliCommand } from "./commands.js";

export interface CliResult {
  readonly exitCode: number;
  readonly json: boolean;
  readonly payload: unknown;
}

const USAGE = [
  "Usage: harness <command> [args] [--root <dir>] [--json]",
  "Commands:",
  "  status                              Show runtime state, lock status, and feature counts",
  "  start <feature-id> [--max-iterations N] [--max-self-verify N] [--max-infra N]",
  "                                      Start a single eligible feature run with optional retry budgets",
  "  transition <phase> [--reason <txt>] Advance active run to a legal execution phase (maker role)",
  "  submit [--snapshot <hash>]          Bind source snapshot and submit active feature for review",
  "  snapshot                            Compute deterministic SHA-256 hash of workspace sources",
  "  capabilities                        Detect Antigravity/platform delegation capabilities",
  "  handoff                             Build unbiased CheckerInputPacket for awaiting_review run",
  "  gate <evaluation-record.json>       Verify bound evaluation record and apply quality gate verdict",
  "  resume                              Recover stale lock if present and inspect resumable state",
  "  recover                             Idempotently recover interrupted transactions and checkpoints",
  "  bootstrap [--setup|--verify-only]   Run safe read-only verification or explicit lockfile setup",
  "  context [--persist]                 Build minimal progressive-disclosure startup context manifest",
  "  scope-check [--files a,b]           Validate changed files against active feature scope",
  "  scope-approve --file <p> --reason <t> Record explicit human approval for material scope expansion",
  "  events [--run <id>] [--archive]     Inspect reconstructed event timeline or archive completed logs",
  "  scaffold [dir] [--name <p>] [--force] Scaffold Harness V2 into a new or existing project",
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
    const [command, arg1, ...extra] = parsed.positionals;
    const res = dispatchCliCommand({ command: command ?? "", arg1, extra, root, flags: parsed.flags });
    return { exitCode: res.exitCode, json: wantJson, payload: res.payload };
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
    } else if (token === "--setup") {
      flags.setup = "true";
    } else if (token === "--verify-only") {
      flags["verify-only"] = "true";
    } else if (token === "--persist") {
      flags.persist = "true";
    } else if (token === "--archive") {
      flags.archive = "true";
    } else if (token === "--force") {
      flags.force = "true";
    } else if (
      token === "--root" ||
      token === "--name" ||
      token === "--reason" ||
      token === "--snapshot" ||
      token === "--files" ||
      token === "--file" ||
      token === "--run" ||
      token === "--max-iterations" ||
      token === "--max-self-verify" ||
      token === "--max-infra"
    ) {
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

function formatHumanOutput(payload: unknown): string {
  if (payload && typeof payload === "object" && "usage" in payload) {
    return String((payload as { usage: string }).usage);
  }
  return JSON.stringify(payload, null, 2);
}
