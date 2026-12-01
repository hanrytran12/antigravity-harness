# Evaluator Rubric

> Independent scoring guide used by the Checker (Evaluator) to assess every submission.
> Score each criterion from 1 to 5. Do not be lenient to avoid conflict.

## Scoring Scale

- **5 — Exemplary**: Thorough, cleanly structured, independently verified with zero defects.
- **4 — Solid**: Meets all requirements with strong, specific evidence; minor polish optional.
- **3 — Acceptable with Caveats**: Mostly works, but has minor gaps or weak spots to fix soon.
- **2 — Deficient**: Missing key requirements, failing checks, or vague/unverified claims.
- **1 — Failing**: Broken, incomplete, violates core harness rules, or lacks evidence.

## Criteria

### 1. Build & Compile
- **5**: Type-check, lint, build, and tests all pass cleanly with zero warnings/errors.
- **3**: Builds and passes core checks, with minor non-blocking warnings.
- **1**: Fails type-check, build, or tests; introduces broken imports or `any` abuse.

### 2. Harness Completeness (Including Maker-Checker Loop)
- **5**: All 6 subsystems are intact, wired together, and actively enforced.
- **3**: Core files exist, but cross-references or loop transitions have minor gaps.
- **1**: Missing required harness files or broken Maker-Checker enforcement.

### 3. Documentation Quality
- **5**: Clear, concise (< 200 lines/file), up to date, follows progressive disclosure.
- **3**: Accurate overall, but verbose or slightly out of sync with changes.
- **1**: Outdated, contradictory, bloated, or missing required sections.

### 4. State Management
- **5**: `feature_list.json`, `progress.md`, `session-handoff.md`, and `loop-state.md` are valid, accurate, and synchronized.
- **3**: State files are valid but missing minor details or timestamps.
- **1**: Invalid JSON, stale/misleading state, or hidden unfinished work.

### 5. Verification Mechanisms
- **5**: `init.sh`, `audit-harness.sh`, tests, and checklist run independently and exit 0.
- **3**: Scripts pass, but test coverage for new behavior is thin.
- **1**: Verification scripts fail, are non-executable, or checks were skipped.

### 6. Scope Control
- **5**: Strictly one feature at a time; minimal, focused diff; no unauthorized status changes.
- **3**: Mostly focused, with minor unrelated formatting or cleanup edits.
- **1**: Scope creep across multiple features or Maker self-marked `"pass"`.

### 7. Session Lifecycle
- **5**: Startup checks run, clean-state checklist completed, handoff allows seamless resume.
- **3**: Handoff present but leaves minor ambiguity for the next session.
- **1**: Dirty workspace, missing handoff, or unsafe intermediate commit.

### 8. Maker-Checker Loop Effectiveness
- **5**: Strict Maker/Checker separation; every iteration logged in `loop-state.md`; issues resolved systematically.
- **3**: Loop followed, though issue tracking or iteration logs lack detail.
- **1**: Maker bypassed Evaluator, overrode verdict, or failed to log iterations.

### 9. Evidence Quality
- **5**: Concrete file paths, exact test names, command outputs, and log excerpts independently reproduced.
- **3**: Specific paths/tests cited, but missing exact command output excerpts.
- **1**: Vague assertions (`"works fine"`, `"looks good"`) or unverified claims. **Auto-FAIL.**

## Overall Score & Pass Gate

| Criterion | Score (1-5) | Notes |
|-----------|-------------|-------|
| 1. Build & Compile | | |
| 2. Harness Completeness | | |
| 3. Documentation Quality | | |
| 4. State Management | | |
| 5. Verification Mechanisms | | |
| 6. Scope Control | | |
| 7. Session Lifecycle | | |
| 8. Maker-Checker Loop Effectiveness | | |
| 9. Evidence Quality | | |
| **Overall Average** | | **Pass Gate: Avg >= 4.0, no score < 3, Evidence >= 4** |

## Evaluator Notes

- Mandatory automatic FAIL conditions:
  - Evidence Quality < 4 (vague or unverified claims).
  - Any critical verification command (`init.sh`, type-check, tests, `audit-harness.sh`) exits non-zero.
  - Generator attempted to set `status = "pass"` directly.
