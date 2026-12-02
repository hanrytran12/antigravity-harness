import { isExecutionPhase } from "../domain/transitions.js";
import { RecoveryCoordinator } from "../runtime/recovery-coordinator.js";
import { RuntimeController } from "../runtime/state-machine.js";
import { HarnessError } from "../shared/errors.js";
import { dispatchQueryOrToolCommand } from "./query-commands.js";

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

  const delegated = dispatchQueryOrToolCommand({ command, arg1, extra, root, flags, controller });
  if (delegated !== null) {
    return delegated;
  }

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
    "scope-approve": ["root", "file", "reason"],
    events: ["root", "run", "archive"],
    scaffold: ["root", "name", "force"]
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

function parseOptionalIntFlag(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^-?\d+$/.test(raw)) {
    throw new HarnessError("ERR_CLI_USAGE", `Flag --${name} must be an integer, got '${raw}'`);
  }
  return Number.parseInt(raw, 10);
}
