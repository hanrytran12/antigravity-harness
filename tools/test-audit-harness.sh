#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AUDIT_SCRIPT="$REPO_ROOT/tools/audit-harness.sh"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT

TESTS_PASSED=0
TESTS_FAILED=0

create_valid_fixture() {
  local dir="$1"
  mkdir -p "$dir/docs" "$dir/evaluations" "$dir/skills/sample-skill" "$dir/tools"
  cat > "$dir/AGENTS.md" <<'EOF'
# AGENTS
## Startup Rules
## Maker-Checker
Use pending-review and evaluator via invoke_subagent.
Work on one feature at a time.
## Definition of Done
EOF
  printf '# Loop State\n### Loop State\n' > "$dir/session-handoff.md"
  local files=(
    "ANTIGRAVITY.md" "progress.md" "clean-state-checklist.md" "evaluator-rubric.md"
    "quality-document.md" "maker-prompt.md" "checker-prompt.md" "loop-state.md"
    ".gitignore" "docs/ARCHITECTURE.md" "docs/PRODUCT.md" "docs/RELIABILITY.md"
    "skills/sample-skill/SKILL.md"
  )
  for f in "${files[@]}"; do printf '# fixture\n' > "$dir/$f"; done
  printf '{"project":"fixture","features":[{"id":"f1","name":"F1","status":"pending"}]}\n' > "$dir/feature_list.json"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$dir/init.sh"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$dir/tools/audit-harness.sh"
  chmod +x "$dir/init.sh" "$dir/tools/audit-harness.sh"
}

run_case() {
  local name="$1" expected_exit="$2" expected_pattern="$3"
  shift 3
  local output="" actual_exit=0
  set +e; output="$("$@" 2>&1)"; actual_exit=$?; set -e
  if [[ "$actual_exit" -ne "$expected_exit" ]]; then
    echo "[FAIL] $name - expected exit $expected_exit, got $actual_exit"
    echo "$output"
    TESTS_FAILED=$((TESTS_FAILED + 1))
    return
  fi
  if [[ -n "$expected_pattern" ]] && ! grep -qF "$expected_pattern" <<< "$output"; then
    echo "[FAIL] $name - output missing expected text: $expected_pattern"
    echo "$output"
    TESTS_FAILED=$((TESTS_FAILED + 1))
    return
  fi
  echo "[PASS] $name"
  TESTS_PASSED=$((TESTS_PASSED + 1))
}

echo "=== Running audit-harness.sh Test Suite ==="

# 1. Live repository passes (and from external working directory)
run_case "test_live_repository_passes" 0 "Audit Result: PASSED (all 6 subsystems verified)" \
  bash "$AUDIT_SCRIPT" "$REPO_ROOT"

# 2. Help flag prints usage and exits 0
run_case "test_help_flag_exits_zero" 0 "Usage: bash tools/audit-harness.sh [target-dir]" \
  bash "$AUDIT_SCRIPT" --help

# 3. Extra arguments fail cleanly
run_case "test_too_many_args_fails" 1 "[FAIL] Too many arguments." \
  bash "$AUDIT_SCRIPT" "$REPO_ROOT" "$REPO_ROOT"

# 4. Explicit empty string argument fails cleanly
run_case "test_empty_target_arg_fails" 1 "[MISSING] Target directory does not exist:" \
  bash "$AUDIT_SCRIPT" ""

# 5. Nonexistent target directory fails cleanly
run_case "test_missing_target_dir_fails" 1 "[MISSING] Target directory does not exist:" \
  bash "$AUDIT_SCRIPT" "$TMP_ROOT/does-not-exist"

# 6. Valid fixture with pending feature passes all 35 checks
FX_PENDING="$TMP_ROOT/valid-pending"
create_valid_fixture "$FX_PENDING"
run_case "test_valid_fixture_pending_passes" 0 "Passed: 35 | Failed: 0" \
  bash "$AUDIT_SCRIPT" "$FX_PENDING"

# 7. Valid fixture with ALL features passed (and verified) passes
FX_ALL_PASS="$TMP_ROOT/all-pass"
create_valid_fixture "$FX_ALL_PASS"
printf '# Report\nVerdict: PASS\n' > "$FX_ALL_PASS/evaluations/evaluation-report-f1-iter-1.md"
cat > "$FX_ALL_PASS/feature_list.json" <<'EOF'
{"project":"fixture","features":[{"id":"f1","name":"F1","status":"pass","verifiedBy":"evaluator","evidencePath":"evaluations/evaluation-report-f1-iter-1.md"}]}
EOF
run_case "test_valid_fixture_all_pass_verified_passes" 0 "Passed: 35 | Failed: 0" \
  bash "$AUDIT_SCRIPT" "$FX_ALL_PASS"

# 8. [1/6] Missing docs/ARCHITECTURE.md fails
FX_NO_DOC="$TMP_ROOT/no-doc"
create_valid_fixture "$FX_NO_DOC"
rm -f "$FX_NO_DOC/docs/ARCHITECTURE.md"
run_case "test_missing_instruction_file_fails" 1 "[MISSING] docs/ARCHITECTURE.md exists" \
  bash "$AUDIT_SCRIPT" "$FX_NO_DOC"

# 9. [2/6] Malformed feature_list.json fails
FX_BAD_JSON="$TMP_ROOT/bad-json"
create_valid_fixture "$FX_BAD_JSON"
printf '{invalid\n' > "$FX_BAD_JSON/feature_list.json"
run_case "test_invalid_feature_list_json_fails" 1 "[MISSING] feature_list.json valid JSON" \
  bash "$AUDIT_SCRIPT" "$FX_BAD_JSON"

# 10. [3/6] CRLF line endings in init.sh fails
FX_CRLF="$TMP_ROOT/crlf-init"
create_valid_fixture "$FX_CRLF"
printf '#!/usr/bin/env bash\r\nexit 0\r\n' > "$FX_CRLF/init.sh"
chmod +x "$FX_CRLF/init.sh"
run_case "test_crlf_init_script_fails" 1 "[FAIL] init.sh contains CRLF line endings (expected LF)" \
  bash "$AUDIT_SCRIPT" "$FX_CRLF"

# 11. [3/6] Core harness file >= 200 lines fails
FX_LONG="$TMP_ROOT/over-200"
create_valid_fixture "$FX_LONG"
for _ in $(seq 1 200); do echo "line" >> "$FX_LONG/AGENTS.md"; done
run_case "test_file_over_200_lines_fails" 1 "(must be < 200)" \
  bash "$AUDIT_SCRIPT" "$FX_LONG"

# 12. [4/6] Empty features array fails
FX_EMPTY="$TMP_ROOT/empty-features"
create_valid_fixture "$FX_EMPTY"
printf '{"project":"fixture","features":[]}\n' > "$FX_EMPTY/feature_list.json"
run_case "test_empty_features_array_fails" 1 "[FAIL] feature_list.json features schema invalid or empty" \
  bash "$AUDIT_SCRIPT" "$FX_EMPTY"

# 13. [4/6] Multiple features pending-review simultaneously fails
FX_MULTI="$TMP_ROOT/multi-review"
create_valid_fixture "$FX_MULTI"
cat > "$FX_MULTI/feature_list.json" <<'EOF'
{"project":"fixture","features":[{"id":"f1","name":"F1","status":"pending-review"},{"id":"f2","name":"F2","status":"pending-review"}]}
EOF
run_case "test_multiple_pending_review_fails" 1 "[FAIL] Multiple features are pending-review simultaneously" \
  bash "$AUDIT_SCRIPT" "$FX_MULTI"

# 14. [5/6] Missing Loop State section in session-handoff.md fails
FX_NO_LOOP="$TMP_ROOT/no-loop-state"
create_valid_fixture "$FX_NO_LOOP"
printf '# Session Handoff\n' > "$FX_NO_LOOP/session-handoff.md"
run_case "test_missing_handoff_loop_state_fails" 1 "[MISSING] session-handoff.md has Loop State section" \
  bash "$AUDIT_SCRIPT" "$FX_NO_LOOP"

# 15. [6/6] Missing evaluations/ directory fails
FX_NO_EVAL="$TMP_ROOT/no-eval"
create_valid_fixture "$FX_NO_EVAL"
rmdir "$FX_NO_EVAL/evaluations"
run_case "test_missing_evaluations_dir_fails" 1 "[MISSING] evaluations/ directory" \
  bash "$AUDIT_SCRIPT" "$FX_NO_EVAL"

# 16. [6/6] Feature self-marked pass without verifiedBy="evaluator" fails
FX_SELF_PASS="$TMP_ROOT/self-pass"
create_valid_fixture "$FX_SELF_PASS"
printf '# Report\n' > "$FX_SELF_PASS/evaluations/r.md"
cat > "$FX_SELF_PASS/feature_list.json" <<'EOF'
{"project":"fixture","features":[{"id":"f1","name":"F1","status":"pass","verifiedBy":"generator","evidencePath":"evaluations/r.md"}]}
EOF
run_case "test_self_marked_pass_without_evaluator_fails" 1 "[FAIL] Passed feature missing verifiedBy='evaluator' or report file" \
  bash "$AUDIT_SCRIPT" "$FX_SELF_PASS"

# 17. [6/6] Passed feature with nonexistent evidencePath report file fails
FX_NO_REPORT="$TMP_ROOT/missing-report"
create_valid_fixture "$FX_NO_REPORT"
cat > "$FX_NO_REPORT/feature_list.json" <<'EOF'
{"project":"fixture","features":[{"id":"f1","name":"F1","status":"pass","verifiedBy":"evaluator","evidencePath":"evaluations/nonexistent.md"}]}
EOF
run_case "test_pass_missing_evidence_report_fails" 1 "[FAIL] Passed feature missing verifiedBy='evaluator' or report file" \
  bash "$AUDIT_SCRIPT" "$FX_NO_REPORT"

# 18-19. [6/6] Windows drive-letter & untrimmed evidencePath fail identically across Node and Python
FX_DRIVE="$TMP_ROOT/drive-path"
create_valid_fixture "$FX_DRIVE"
printf '{"project":"fixture","features":[{"id":"f1","name":"F1","status":"pass","verifiedBy":"evaluator","evidencePath":"C:/Windows/win.ini"}]}\n' > "$FX_DRIVE/feature_list.json"
run_case "test_pass_windows_drive_letter_evidence_fails" 1 "[FAIL] Passed feature missing verifiedBy='evaluator' or report file" \
  bash "$AUDIT_SCRIPT" "$FX_DRIVE"

FX_TRIM="$TMP_ROOT/untrimmed-path"
create_valid_fixture "$FX_TRIM"
printf '# Report\n' > "$FX_TRIM/evaluations/r.md"
printf '{"project":"fixture","features":[{"id":"f1","name":"F1","status":"pass","verifiedBy":"evaluator","evidencePath":" evaluations/r.md "}]}\n' > "$FX_TRIM/feature_list.json"
run_case "test_pass_untrimmed_evidence_path_fails" 1 "[FAIL] Passed feature missing verifiedBy='evaluator' or report file" \
  bash "$AUDIT_SCRIPT" "$FX_TRIM"

echo ""
echo "=== Test Summary ==="
echo "Passed: $TESTS_PASSED | Failed: $TESTS_FAILED"
if [[ "$TESTS_FAILED" -gt 0 ]]; then exit 1; fi
exit 0
