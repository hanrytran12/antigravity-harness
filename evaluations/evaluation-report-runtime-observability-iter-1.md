# Evaluation Report — `runtime-observability` (Iteration 1)

## Metadata
- **Feature ID**: `runtime-observability`
- **Feature Name**: Observability & Audit Trail
- **Run ID**: `run-20261202020008-84b4a591`
- **Iteration**: `1` (`runtime-observability-iter-1`)
- **Evaluated At**: `2026-12-02T02:15:52.556Z` (`2026-12-02T09:15:52+07:00`)
- **Evaluated By**: `evaluator` (independent fresh-context subagent)
- **Bound Snapshot Hash**: `sha256:a0c141d7e211bbc4c7c02996e3852bcabe6a9b40d172a4ec2833b93bca38565c` (`79` files)
- **Git HEAD**: `cacaba7ab4df30a6b2172cf8617db58b4337c3d4`
- **Evaluation Record**: `evaluations/evaluation-record-runtime-observability-iter-1.json`
- **Verdict**: **FAIL**

---

## Independent Verification Results

| Command | Exit Code | Status | Independent Output Summary |
|---------|-----------|--------|----------------------------|
| `npm run check` | `0` | `PASS` | `tsc --noEmit` exited `0` with zero errors |
| `npm run build` | `0` | `PASS` | `tsc` compiled cleanly to `dist/` |
| `npm test` | `0` | `PASS` | `tests 50 \| suites 16 \| pass 50 \| fail 0` (`SecretRedactor` 2/2, `RuntimeObservabilityAndAuditTrail` 3/3) |
| `bash init.sh` | `0` | `PASS` | `Passed: 27 \| Failed: 0 \| Skipped: 1 \| N/A: 0` (read-only verify; zero `npm install`) |
| `bash tools/audit-harness.sh .` | `0` | `PASS` | `Passed: 35 \| Failed: 0` (all 6 subsystems verified) |
| `bash tools/test-init.sh` | `0` | `PASS` | `Passed: 30 \| Failed: 0` |
| `bash tools/test-audit-harness.sh` | `0` | `PASS` | `Passed: 19 \| Failed: 0` |
| `node dist/src/cli/index.js verify --json` | `0` | `PASS` | `valid: true`, `issues: []`, `activeFeatureId: "runtime-observability"`, `activePhase: "awaiting_review"`, `pending: 3, pending-review: 1, failed: 0, pass: 9` |
| `node dist/src/cli/index.js snapshot --json` | `0` | `PASS` | `snapshotHash: "sha256:a0c141d7e211bbc4c7c02996e3852bcabe6a9b40d172a4ec2833b93bca38565c"`, `fileCount: 79`, `gitHead: "cacaba7ab4df30a6b2172cf8617db58b4337c3d4"` |
| `node dist/src/cli/index.js events --json` | `0` | `PASS` | `activeRunId: "run-20261202020008-84b4a591"`, `eventCount: 2`, `latestPhase: "awaiting_review"`, `finalOutcome: "ok"`, honest local-trust note present |
| `node dist/src/cli/index.js scope-check --json` | `0` | `PASS` | `inScope: true`, `hasDeclaredScope: true`, `checkedFiles: 22`, `violations: []` |
| Static hygiene audit (`node` across 116 files / 52 TS files) | `0` | `PASS` (with caveat) | `maxAll: 195` (`0` files `>= 200`), `0` CRLF, `0` `any`, `0` default exports, `0` non-kebab names, `0` layer violations; 1 TS type-only cycle (`event-logger.ts <-> event-fs.ts`) |

---

## Independent Adversarial Probes (Isolated Temp Directories)

| Probe | Target | Observed Result | Assessment |
|-------|--------|-----------------|------------|
| `P1_redactor_edges` | JSON-serialized secrets (`{"password":"...","api_key":"...","token":"..."}`), escaped quotes (`DB_PASSWORD="abc\"defSecret99"`), `Authorization:`/`Cookie:` headers, `gho_`/`sk_live_`, `eyI` JWT, truncated PEM, `new Date("invalid")`, `Buffer.from("DB_PASSWORD=hunter2")`, benign keys | Benign keys (`verdictKey`, `snapshotHash`, `runId`) preserved; **HOWEVER** JSON-quoted `password`/`api_key`/`token` leaked verbatim, escaped-quote secret tail leaked, `new Date("invalid")` crashed (`RangeError: Invalid time value`), `Buffer` leaked all 19 raw ASCII bytes, and `Authorization:`/`Cookie:`/`gho_`/`sk_live_`/`eyI` JWT/truncated PEM leaked | **FAIL (Blocking #3)** — redaction bypasses & crash |
| `P2_append_event_corruption` | `appendRuntimeEvent(..., { timestamp: undefined })`, `emitRunEvent(..., { timestamp: undefined })`, untyped `{ schemaVersion: "9.9.9", eventId: "" }`, invalid `iteration: 0` | `...input` overwrote `timestamp` with `undefined` (`JSON.stringify` dropped `timestamp`), clobbered `schemaVersion`/`eventId`, and persisted `iteration: 0`; subsequent `readRunEvents()` threw `ERR_SCHEMA_INVALID` on the logger's own output | **FAIL (Blocking #1)** — logger poisons its own JSONL log |
| `P3_escalation_double_count` | `maxIterations: 1` FAIL verdict via `applyQualityGate()` -> `reconstructRunTimeline()` | `gate-applier.ts` emitted BOTH `quality_gate_verdict (outcome: "escalated")` and `escalation (outcome: "escalated")`; `reconstructRunTimeline()` reported `escalationCount: 2` for a single escalation | **FAIL (Blocking #2)** — double-counted escalation metric |
| `P4_orchestrator_clock` | `runBoundedReviewCycle()` with injected deterministic clock (`options.now` at `2025-01-01T00:00:00Z`) | `checker_invoked` and `checker_result` emitted real wall-clock `2026-12-02` timestamps between `2025-01-01` `feature_submitted` and `quality_gate_verdict` (non-monotonic timeline) | **FAIL (Blocking #2)** — ignored injected clock |
| `P5_startFeature_symlink_atomicity` | `ctrl.startFeature("feat-a")` when `.harness/events` is a symlink/junction to external dir | Threw `ERR_PATH_CONTAINMENT`, **BUT** `feature_list.json` (`lastRunId`) and `.harness/runtime-state.json` (`activeRun` in `planning`) were ALREADY persisted (orphaned active run) | **FAIL (Blocking #4)** — non-atomic partial state mutation |
| `P6_archive_merge` | Archiving new active lines into an existing archived `run-<id>.jsonl` (with and without trailing `\n`) | With trailing `\n`: 2 events preserved in order. Without trailing `\n`: `appendFileSync` concatenated `{...}{...}\n` and unlinked source, permanently corrupting archived file (`ERR_SCHEMA_INVALID: Corrupt JSONL line 1`) | **FAIL (Blocking #4)** — destructive archive merge corruption |
| `P7_symlink_containment` | Dangling symlink on `.harness/events`, symlink on `.harness/archive`, directory at `run-isdir.jsonl`, file symlink at `run-filesym.jsonl` | All 9 read/write/list/archive containment probes rejected with `ERR_PATH_CONTAINMENT` (`listEventRuns` safely excluded file symlink) | **PASS** |
| `P8_summary_schema_torn_pass` | `buildObservabilitySummary(dir, "")`; JSONL with non-string `command`/`evidenceRef`/`exitCode`/`details`; `recoverAndResume()` on torn PASS | `buildObservabilitySummary(dir, "")` failed open (`timeline: null`); tampered optional fields passed `isValidRuntimeEvent()` and leaked `99999` into `evidenceRefs: [99999]`; torn-PASS recovery emitted only `recovery_action:awaiting_review`, leaving timeline `latestPhase: "awaiting_review"` instead of `completed` | **FAIL (Blocking #1 & #2)** — optional-field schema, empty-runId fail-open, incomplete torn-PASS timeline |
| `P9_cli_flags` | CLI `events`, `events --run ../evil`, `events --run ""`, `events --archive --run <active>`, `events --archive` while active, extra positional, foreign flags (`--persist`), `status --run`, `verify --archive` | All 9 CLI flag/scoping checks returned expected exit codes and error codes (`ERR_PATH_CONTAINMENT`, `ERR_CONCURRENT_FEATURE`, `ERR_CLI_USAGE`) | **PASS** |

---

## Evidence Quality Assessment

- **Rating**: `SPECIFIC` (`4 / 5`)
- **Verification**: All 17 claimed file paths and exact line counts (`plans/runtime-observability.md` 30, `redactor.ts` 78, `event-fs.ts` 87, `event-logger.ts` 179, `event-summary.ts` 100, `state-machine.ts` 191, `gate-applier.ts` 171, `recovery-coordinator.ts` 185, `review-orchestrator.ts` 109, `scope-guard.ts` 151, `query-commands.ts` 107, `commands.ts` 116, `index.ts` 133, `loop-state.md` 80, `redactor.test.ts` 64, `observability.test.ts` 151, `loop-state-history-part-1.md` 103), verbatim `snapshotHash`, verbatim `gitHead`, all 5 new test names, and all command summaries reproduced independently. Deducted 1 point because `command_executed`, `recovery_action`, `escalation`, and archive-merge claims were neither exercised nor evidenced.

---

## Rubric Scores

| Criterion | Score (1-5) | Notes |
|-----------|-------------|-------|
| 1. Build & Compile | 4 | `tsc --noEmit`, `tsc`, and `npm test` (50/50) exit `0`; `< 200` lines (max 195), `0` CRLF, `0` `any`, named exports, clean layers; `-1` for TS type-only cycle (`event-logger.ts <-> event-fs.ts`). |
| 2. Harness Completeness | 4 | All 6 subsystems pass `audit-harness.sh` (35/0), CLI cleanly decomposed (`query-commands.ts`), honest local-trust note present; `-1` because `command_executed` is never emitted in `src/` despite AC1. |
| 3. Documentation Quality | 4 | Plan (30 lines), `loop-state.md` (80 lines), and `.harness/archive/loop-state-history-part-1.md` (103 lines, all 11 prior iterations intact) are concise and pure LF; `-1` for AC1 `commands` instrumentation gap & `run-run-` naming quirk. |
| 4. State Management | 2 | `appendRuntimeEvent()`/`emitRunEvent()` clobbers `timestamp` via spread order (`{ timestamp: undefined }` poisons JSONL), `startFeature()` mutates canonical state before event-dir symlink validation, archive merge corrupts files lacking trailing `\n`, `escalationCount` double-counts (`2` for 1), `review-orchestrator.ts` ignores `options.now`, torn-PASS recovery leaves `latestPhase: "awaiting_review"`, `buildObservabilitySummary(dir, "")` fails open, and `isValidRuntimeEvent()` skips optional-field validation. |
| 5. Verification Mechanisms | 2 | `redactor.ts` leaks JSON-quoted secrets (`{"password":"..."}`), escaped-quote tails, `Buffer` bytes, `Authorization:`/`Cookie:`/`gho_`/`sk_live_`/`eyI` JWT/truncated PEM, and throws `RangeError` on invalid `Date`; 5-test suite misses `command_executed`, `recovery_action`, `escalation`, FAIL/multi-iteration timelines, archive merge, `.harness/archive` & dangling symlinks, atomic `startFeature` symlink check, and CLI negative tests. |
| 6. Scope Control | 5 | Strictly scoped to `runtime-observability`; `harness scope-check --json` passed (`inScope: true`, `violations: []`); Maker did not self-mark `"pass"`. |
| 7. Session Lifecycle | 4 | Clean V2 handoff (`awaiting_review`, bound `snapshotHash` invariant across `79` files, verbatim `gitHead`, archived early `loop-state.md` history). |
| 8. Maker-Checker Loop Effectiveness | 5 | Strict Maker-Checker isolation via fresh Evaluator subagent, unbiased handoff packet, immutable iteration artifacts, accurate `loop-state.md` entry. |
| 9. Evidence Quality | 4 | `SPECIFIC`: exact paths, 17/17 verified line counts, exact test names, verbatim `snapshotHash`/`gitHead`, and independently reproduced command outputs. |
| **Overall Average** | **3.78** | **FAIL — Avg `3.78 < 4.0`, Min Score `2 < 3` (Criteria 4 & 5), and 5 blocking issues.** |

---

## Clean State Checklist Review

- **Build & Architecture**: Mostly PASS (`tsc --noEmit`, `tsc`, `npm test`, `< 200` lines, `0` CRLF, clean layers), minor type-only cycle (`event-logger.ts <-> event-fs.ts`).
- **Logging & Data Integrity**: **FAIL** due to Blocking Issues #1–#4 (JSON-string redaction leak, `Invalid Date` crash, logger spread-order JSONL corruption, non-atomic state write on symlinked `.harness/events`, archive-merge corruption, double-counted escalations).
- **Repository & Handoff**: `clean-state-checklist.md`, `progress.md`, and `session-handoff.md` still reflect Feature 6 (`context-planning-management`), as expected before PASS.

---

## Blocking Issues Found (Must Fix Before Iteration 2)

1. **Logger spread-order corruption & unchecked schema on write/read (`src/runtime/event-logger.ts` L72-87, `src/runtime/event-fs.ts` L71-87)**:
   - In `appendRuntimeEvent()`, `...input` is spread *after* `schemaVersion`, `eventId`, and `timestamp`. Passing `{ timestamp: undefined }` (legal in both `NewRuntimeEventInput` and `emitRunEvent()`'s `extra` parameter) overwrites `timestamp` with `undefined`, causing `JSON.stringify()` to drop `"timestamp"` and permanently poisoning `.harness/events/run-<id>.jsonl` so `readRunEvents()` throws `ERR_SCHEMA_INVALID` (`P2_append_event_corruption`). Untyped spreads can also overwrite `schemaVersion`/`eventId`, and invalid fields (`iteration: 0`, bad `timestamp`) persist unchecked.
   - In `isValidRuntimeEvent()`, optional fields (`command`, `exitCode`, `durationMs`, `evidenceRef`, `errorCode`, `details`) are unvalidated, allowing tampered JSONL to inject non-strings like `99999` into `timeline.evidenceRefs` (`P8_summary_schema_torn_pass`).
   - **Recommendation**: Place `...input` *before* canonical fields (`schemaVersion: SCHEMA_VERSION`, `eventId: generateId("evt")`, `timestamp: input.timestamp ?? new Date().toISOString()`, `runId: safeRunId`), strip undefined optional properties cleanly, validate `isValidRuntimeEvent(redacted)` *before* `fs.appendFileSync()` (throwing `ERR_SCHEMA_INVALID` on invalid events), and validate optional field types in `isValidRuntimeEvent()` (`command`/`evidenceRef`/`errorCode` string when defined, `exitCode` integer, `durationMs` finite number `>= 0`, `details` plain non-null non-array object).

2. **Timeline reconstruction defects: escalation double-counting, non-monotonic orchestrator clock, incomplete torn-PASS timeline, and empty-`runId` fail-open (`src/runtime/gate-applier.ts` L162-169, `src/runtime/event-summary.ts` L75 & L86-97, `src/runtime/review-orchestrator.ts` L65-80, `src/runtime/recovery-coordinator.ts` L176-181)**:
   - `gate-applier.ts` emits both `quality_gate_verdict` (`outcome: "escalated"`) and `escalation` (`outcome: "escalated"`) on a single `maxIterations` FAIL, causing `event-summary.ts` L75 (`e.eventType === "escalation" || e.outcome === "escalated"`) to report `escalationCount: 2` for 1 escalation (`P3_escalation_double_count`).
   - `review-orchestrator.ts` ignores `options.now` in both `emitRunEvent()` calls (`checker_invoked`, `checker_result`), producing out-of-order wall-clock timestamps inside deterministic-clock runs (`P4_orchestrator_clock`).
   - `recoverAndResume()` on torn PASS (`reconcileTornPass`) only emits `recovery_action` with stale `phase: "awaiting_review"` and omits `quality_gate_verdict`/`run_completed`, leaving `reconstructRunTimeline().latestPhase === "awaiting_review"` on a passed feature (`P8_summary_schema_torn_pass`).
   - `buildObservabilitySummary(dir, "")` treats `""` as falsy on L97 (`targetRunId ? ... : null`) and returns `timeline: null` instead of throwing `ERR_PATH_CONTAINMENT` (`P8_summary_schema_torn_pass`).
   - **Recommendation**: Count `escalationCount` strictly on `e.eventType === "escalation"` (or emit `quality_gate_verdict` with `outcome: "fail"` followed by `escalation` with `outcome: "escalated"`); forward `timestamp: new Date((options.now ?? Date.now)()).toISOString()` in `review-orchestrator.ts`; emit completion/reconciled verdict events (or set `phase: "completed"`) during torn-PASS reconciliation; and check `requestedRunId !== undefined` -> `assertSafeRunId(requestedRunId)` (and `targetRunId !== null`) in `buildObservabilitySummary()`.

3. **Secret/PII redaction bypasses & `Invalid Date` crash (`src/shared/redactor.ts` L1-78)**:
   - `redactString()` fails to redact JSON-serialized secrets (`{"password":"...","api_key":"...","token":"..."}`) because Pattern 6 does not permit closing quotes before `:`, leaks secret tails after escaped quotes (`DB_PASSWORD="abc\"defSecret99"`), and misses `Authorization:`/`Cookie:`/`Set-Cookie:` headers, GitHub `gh[ousr]_` and Stripe `sk_(?:live|test)_` tokens, `eyI` JWT headers / trailing `-`/`_` signatures, and truncated/unclosed PEM private key blocks (`P1_redactor_edges`).
   - `redactValue()` throws `RangeError: Invalid time value` on `new Date("invalid")` and leaks raw ASCII bytes of `Buffer`/`Uint8Array` via `Object.entries()` (`P1_redactor_edges`).
   - **Recommendation**: Update Pattern 6 to match optional surrounding quotes around key names (`["']?\s*[:=]\s*`) and escaped quotes inside quoted values (`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'`); add patterns for `Authorization:`/`Cookie:`/`Set-Cookie:` headers, `gh[pousr]_`, `sk_(?:live|test)_`, broader base64url JWTs (`ey[A-Za-z0-9_-]{8,}\.ey[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}` without trailing `\b` breaking `-`/`_`), and truncated `-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*`; guard `Number.isNaN(value.getTime())` for `Date` (`"Invalid Date"`); and redact/placeholder `Buffer`/`Uint8Array` (`"[REDACTED_BINARY]"`) and handle `BigInt` safely (`value.toString()`).

4. **Non-atomic canonical mutation before event-log containment check & destructive archive-merge newline bug (`src/runtime/state-machine.ts` L106-111, L138-139, L164-166; `src/runtime/gate-applier.ts`; `src/runtime/scope-guard.ts`; `src/runtime/event-logger.ts` L165-175)**:
   - `startFeature()` (and `transitionPhase()`, `submitForReview()`, `applyQualityGateVerdict()`, `approveScopeExpansion()`) persist `feature_list.json` and `.harness/runtime-state.json` BEFORE `emitRunEvent()` validates `.harness/events` symlink/containment, leaving orphaned `activeRun` state when `.harness/events` is a symlink (`P5_startFeature_symlink_atomicity`).
   - `archiveCompletedRunEvents()` merges into an existing archived file via `fs.appendFileSync(dest, payload)` without ensuring a `\n` separator when non-empty `dest` lacks a trailing newline, corrupting the merged JSONL and then deleting `src` (`P6_archive_merge`).
   - **Recommendation**: Add a pre-flight `assertEventLogWritable(repoRoot, runId)` helper (validating `SAFE_RUN_ID_RE`, `.harness/events` containment, and regular-file/missing target) and call it *before* persisting `feature_list.json`/`runtime-state.json` in mutators. In `archiveCompletedRunEvents()`, when `destExists`, check whether existing non-empty `dest` ends with `\n` (prepending `\n` if needed) and write the merged content via atomic temp+rename (or validate before unlinking `src`) so no merge can corrupt archived logs.

5. **Acceptance Criterion 1 `command_executed` instrumentation gap & thin test coverage (`src/runtime/bootstrap-verifier.ts` or `src/cli/query-commands.ts`, `tests/redactor.test.ts`, `tests/observability.test.ts`)**:
   - `feature_list.json` AC1 explicitly requires structured JSONL events to capture `commands`, yet zero code paths in `src/` ever emit `command_executed` or record `command`/`exitCode` (making `command_executed` and `timeline.commandCount` unexercised dead paths in production runs).
   - The 5 new unit tests leave critical paths untested: `command_executed`/`commandCount`, `recovery_action`/`recoveryCount` (including torn PASS), `escalation`/`escalationCount`, FAIL & multi-iteration (`[1, 2]`) timelines, `{ timestamp: undefined }` spread safety, archive merging (with/without trailing `\n`), explicit `--run` archiving, symlinked `.harness/archive` & dangling symlinks, atomic `startFeature()` symlink failure, JSON/header/Buffer/Invalid-Date redaction, `buildObservabilitySummary(dir, "")`, and negative CLI `events` cases.
   - **Recommendation**: Wire `command_executed` emission into command-running verification paths when an active run exists (e.g., `runBootstrapVerification` / CLI `bootstrap` recording executed `npm ci`/`npm run check`/`npm run test`/`npm run lint` with redacted command, `exitCode`, and `durationMs`, or a `recordCommandExecution()` runtime helper invoked by CLI/runtime verification commands), and expand `tests/redactor.test.ts` and `tests/observability.test.ts` to cover all 5 blocking defects and edge cases above.

---

## Non-Blocking Observations

1. **TS type-only circular import (`src/runtime/event-logger.ts <-> src/runtime/event-fs.ts`)**: `event-fs.ts` L7 imports `type { RuntimeEvent, RuntimeEventOutcome, RuntimeEventType }` from `./event-logger.js`. Moving event types to `src/domain/types.ts` or `src/runtime/event-fs.ts` removes the source-level cycle completely.
2. **Double `run-run-` filename prefix**: Because `createInitialRun()` creates `runId = "run-..."` and `event-logger.ts` formats `run-${safeRunId}.jsonl`, live files are named `.harness/events/run-run-20261202020008-84b4a591.jsonl` (consistent with `plans/runtime-observability.md` L9 and `scanEventRunIds()`). Avoiding duplicate `run-` prefixing (or documenting it explicitly) improves ergonomics.
3. **`review-orchestrator.ts` emits outside `withWorkspaceLock`**: `checker_invoked` and `checker_result` append without workspace locking, unlike `state-machine.ts`/`gate-applier.ts`/`recovery-coordinator.ts`/`scope-guard.ts`.
4. **Live `.harness/events/run-run-20261202020008-84b4a591.jsonl` contains 2 events** (`phase_transition` and `feature_submitted`) because `startFeature` and `planning -> implementing` executed before Iteration 1 compiled `event-logger.ts` (expected while bootstrapping Feature 7; Iteration 2 will capture full retry/gate lifecycle automatically).
5. **`clean-state-checklist.md`, `progress.md`, and `session-handoff.md`** still reference Feature 6 (`context-planning-management`); update during post-PASS Step 9 handoff.
