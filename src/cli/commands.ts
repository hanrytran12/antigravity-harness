import * as fs from "node:fs";
import * as path from "node:path";
import { buildCheckerInputPacket, detectAntigravityCapabilities } from "../adapters/antigravity-adapter.js";
import { isExecutionPhase } from "../domain/transitions.js";
import { runBootstrapVerification } from "../runtime/bootstrap-verifier.js";
import { buildStartupContextManifest } from "../runtime/context-planner.js";
import { RecoveryCoordinator } from "../runtime/recovery-coordinator.js";
import { approveScopeExpansion, checkFeatureScope } from "../runtime/scope-guard.js";
import { RuntimeController } from "../runtime/state-machine.js";
import { loadFeatureCatalog } from "../runtime/state-store.js";
import { HarnessError } from "../shared/errors.js";
import { computeSourceSnapshot } from "../shared/snapshot-hash.js";

export interface DispatchInput {
  readonly command: string;
  readonly arg1: string | undefined;
  readonly extra: readonly string[];
  readonly root: string;
  readonly flags: Readonly<Record<string, string>>;
}

export function dispatchCliCommand(input: DispatchInput): { readonly exitCode: number; readonly payload: unknown } {
  const { command, arg1, extra, root, flags } = input;
  assertFlagsForCommand(command, flags);
  const controller = new RuntimeController(root);
  const recovery = new RecoveryCoordinator(root);

  switch (command) {
    case "status":
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      return { exitCode: 0, payload: { ok: true, data: controller.status() } };
    case "start":
      if (!arg1) {
        throw new HarnessError("ERR_CLI_USAGE", "Missing required argument: <feature-id>");
      }
      assertNoExtraArgs(command, extra);
      return {
        exitCode: 0,
        payload: {
          ok: true,
          data: controller.startFeature(arg1, {
            maxIterations: parseOptionalIntFlag("max-iterations", flags["max-iterations"]),
            maxSelfVerifyRetries: parseOptionalIntFlag("max-self-verify", flags["max-self-verify"]),
            maxInfraRetries: parseOptionalIntFlag("max-infra", flags["max-infra"])
          })
        }
      };
    case "transition":
      if (!arg1 || !isExecutionPhase(arg1)) {
        throw new HarnessError("ERR_CLI_USAGE", `Invalid or missing phase: '${arg1 ?? ""}'`);
      }
      assertNoExtraArgs(command, extra);
      return {
        exitCode: 0,
        payload: { ok: true, data: controller.transitionPhase(arg1, { actor: "maker", reason: flags.reason }) }
      };
    case "submit":
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      return { exitCode: 0, payload: { ok: true, data: controller.submitForReview({ snapshotHash: flags.snapshot }) } };
    case "snapshot":
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      return { exitCode: 0, payload: { ok: true, data: computeSourceSnapshot(root) } };
    case "capabilities":
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      return { exitCode: 0, payload: { ok: true, data: detectAntigravityCapabilities() } };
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
      return { exitCode: 0, payload: { ok: true, data: buildCheckerInputPacket({ run: snap.activeRun, feature, planPath }) } };
    }
    case "gate": {
      if (!arg1) {
        throw new HarnessError("ERR_CLI_USAGE", "Missing required argument: <evaluation-record-path>");
      }
      assertNoExtraArgs(command, extra);
      const applied = controller.applyQualityGate(arg1);
      return { exitCode: applied.outcome.authorized ? 0 : 1, payload: { ok: applied.outcome.authorized, data: applied } };
    }
    case "resume":
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      return { exitCode: 0, payload: { ok: true, data: controller.resume() } };
    case "recover": {
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      const report = recovery.recoverAndResume();
      const ok = report.action !== "artifact_invalid" && report.action !== "await_human_escalation";
      return { exitCode: ok ? 0 : 1, payload: { ok, data: report } };
    }
    case "bootstrap": {
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      if (flags.setup === "true" && flags["verify-only"] === "true") {
        throw new HarnessError("ERR_CLI_USAGE", "Cannot combine --setup and --verify-only");
      }
      const mode = flags.setup === "true" ? "setup" : "verify";
      const report = runBootstrapVerification(root, { mode });
      return { exitCode: report.ok ? 0 : 1, payload: { ok: report.ok, data: report } };
    }
    case "context": {
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      const manifest = buildStartupContextManifest(root, { persist: flags.persist === "true" });
      return { exitCode: 0, payload: { ok: true, data: manifest } };
    }
    case "scope-check": {
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      const changedFiles = flags.files !== undefined ? parseCsvFlag("files", flags.files) : undefined;
      const report = checkFeatureScope(root, { changedFiles });
      return {
        exitCode: report.inScope ? 0 : 1,
        payload: report.inScope
          ? { ok: true, data: report }
          : { ok: false, code: "ERR_SCOPE_VIOLATION", message: `Unexpected files outside active feature scope: ${report.violations.join(", ")}`, data: report }
      };
    }
    case "scope-approve": {
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      if (!flags.file || !flags.reason) {
        throw new HarnessError("ERR_CLI_USAGE", "scope-approve requires --file <path-or-glob> and --reason <txt>");
      }
      const files = parseCsvFlag("file", flags.file);
      const approval = approveScopeExpansion(root, files, flags.reason, "human");
      return { exitCode: 0, payload: { ok: true, data: approval } };
    }
    case "verify": {
      assertNoExtraArgs(command, arg1 ? [arg1, ...extra] : extra);
      const result = controller.verify();
      return { exitCode: result.valid ? 0 : 1, payload: { ok: result.valid, data: result } };
    }
    default:
      throw new HarnessError("ERR_CLI_USAGE", `Unknown command: '${command}'`);
  }
}

function assertFlagsForCommand(command: string, flags: Readonly<Record<string, string>>): void {
  const allowedByCmd: Record<string, readonly string[]> = {
    start: ["root", "max-iterations", "max-self-verify", "max-infra"],
    transition: ["root", "reason"],
    submit: ["root", "snapshot"],
    bootstrap: ["root", "setup", "verify-only"],
    context: ["root", "persist"],
    "scope-check": ["root", "files"],
    "scope-approve": ["root", "file", "reason"]
  };
  const allowed = new Set(allowedByCmd[command] ?? ["root"]);
  for (const key of Object.keys(flags)) {
    if (!allowed.has(key)) {
      throw new HarnessError("ERR_CLI_USAGE", `Flag --${key} is not valid for command '${command}'`);
    }
  }
}

function assertNoExtraArgs(command: string, extra: readonly string[]): void {
  if (extra.length > 0) {
    throw new HarnessError("ERR_CLI_USAGE", `Unexpected extra argument(s) for '${command}': ${extra.join(" ")}`);
  }
}

function parseCsvFlag(name: string, raw: string): string[] {
  const items = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (items.length === 0) {
    throw new HarnessError("ERR_CLI_USAGE", `Flag --${name} must contain at least one path`);
  }
  return items;
}

function parseOptionalIntFlag(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!/^-?\d+$/.test(raw)) {
    throw new HarnessError("ERR_CLI_USAGE", `Flag --${name} must be an integer, got '${raw}'`);
  }
  return Number.parseInt(raw, 10);
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.lstatSync(filePath).isFile();
  } catch {
    return false;
  }
}
