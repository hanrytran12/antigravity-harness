import * as fs from "node:fs";
import * as path from "node:path";
import { buildCheckerInputPacket, detectAntigravityCapabilities } from "../adapters/antigravity-adapter.js";
import { runBootstrapVerification } from "../runtime/bootstrap-verifier.js";
import { buildStartupContextManifest } from "../runtime/context-planner.js";
import { archiveCompletedRunEvents } from "../runtime/event-logger.js";
import { buildObservabilitySummary } from "../runtime/event-summary.js";
import { scaffoldHarnessProject } from "../runtime/project-scaffolder.js";
import { approveScopeExpansion, checkFeatureScope } from "../runtime/scope-guard.js";
import type { RuntimeController } from "../runtime/state-machine.js";
import { loadFeatureCatalog } from "../runtime/state-store.js";
import { HarnessError } from "../shared/errors.js";
import { computeSourceSnapshot } from "../shared/snapshot-hash.js";

export interface QueryDispatchContext {
  readonly command: string;
  readonly arg1: string | undefined;
  readonly extra: readonly string[];
  readonly root: string;
  readonly flags: Readonly<Record<string, string>>;
  readonly controller: RuntimeController;
}

export function dispatchQueryOrToolCommand(
  ctx: QueryDispatchContext
): { readonly exitCode: number; readonly payload: unknown } | null {
  const { command, arg1, extra, root, flags, controller } = ctx;
  const allPos = arg1 ? [arg1, ...extra] : extra;

  switch (command) {
    case "snapshot":
      assertNoExtra(command, allPos);
      return { exitCode: 0, payload: { ok: true, data: computeSourceSnapshot(root) } };
    case "capabilities":
      assertNoExtra(command, allPos);
      return { exitCode: 0, payload: { ok: true, data: detectAntigravityCapabilities() } };
    case "handoff": {
      assertNoExtra(command, allPos);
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
    case "bootstrap": {
      assertNoExtra(command, allPos);
      if (flags.setup === "true" && flags["verify-only"] === "true") {
        throw new HarnessError("ERR_CLI_USAGE", "Cannot combine --setup and --verify-only");
      }
      const report = runBootstrapVerification(root, { mode: flags.setup === "true" ? "setup" : "verify" });
      return { exitCode: report.ok ? 0 : 1, payload: { ok: report.ok, data: report } };
    }
    case "context":
      assertNoExtra(command, allPos);
      return { exitCode: 0, payload: { ok: true, data: buildStartupContextManifest(root, { persist: flags.persist === "true" }) } };
    case "scope-check": {
      assertNoExtra(command, allPos);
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
      assertNoExtra(command, allPos);
      if (!flags.file || !flags.reason) {
        throw new HarnessError("ERR_CLI_USAGE", "scope-approve requires --file <path-or-glob> and --reason <txt>");
      }
      return { exitCode: 0, payload: { ok: true, data: approveScopeExpansion(root, parseCsvFlag("file", flags.file), flags.reason, "human") } };
    }
    case "events": {
      assertNoExtra(command, allPos);
      if (flags.archive === "true") {
        return { exitCode: 0, payload: { ok: true, data: archiveCompletedRunEvents(root, { runId: flags.run }) } };
      }
      return { exitCode: 0, payload: { ok: true, data: buildObservabilitySummary(root, flags.run) } };
    }
    case "scaffold": {
      assertNoExtra(command, extra);
      if (arg1 !== undefined && !arg1.trim()) {
        throw new HarnessError("ERR_CLI_USAGE", "Scaffold target directory cannot be empty");
      }
      const targetDir = arg1 ? path.resolve(root, arg1) : root;
      const result = scaffoldHarnessProject(targetDir, {
        projectName: flags.name,
        force: flags.force === "true"
      });
      return { exitCode: 0, payload: { ok: true, data: result } };
    }
    default:
      return null;
  }
}

function assertNoExtra(command: string, extra: readonly string[]): void {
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

function isRegularFile(filePath: string): boolean {
  try { return fs.lstatSync(filePath).isFile(); } catch { return false; }
}
