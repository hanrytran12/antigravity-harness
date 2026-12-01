#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INIT_SCRIPT="$REPO_ROOT/init.sh"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT

TESTS_PASSED=0
TESTS_FAILED=0

create_valid_fixture() {
  local dir="$1"
  mkdir -p "$dir/docs" "$dir/evaluations" "$dir/skills/sample-skill" "$dir/tools"
  local files=(
    "AGENTS.md" "ANTIGRAVITY.md" "progress.md" "session-handoff.md"
    "clean-state-checklist.md" "evaluator-rubric.md" "quality-document.md"
    "maker-prompt.md" "checker-prompt.md" "loop-state.md" ".gitignore"
    "docs/ARCHITECTURE.md" "docs/PRODUCT.md" "docs/RELIABILITY.md"
    "skills/sample-skill/SKILL.md"
  )
  for f in "${files[@]}"; do
    printf '# fixture\n' > "$dir/$f"
  done
  printf '{"project":"fixture","features":[]}\n' > "$dir/feature_list.json"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$dir/init.sh"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$dir/tools/audit-harness.sh"
  chmod +x "$dir/init.sh" "$dir/tools/audit-harness.sh"
}

run_case() {
  local name="$1"
  local expected_exit="$2"
  local expected_pattern="$3"
  shift 3
  local output=""
  local actual_exit=0
  set +e
  output="$("$@" 2>&1)"
  actual_exit=$?
  set -e
  if [[ "$actual_exit" -ne "$expected_exit" ]]; then
    echo "[FAIL] $name — expected exit $expected_exit, got $actual_exit"
    echo "$output"
    TESTS_FAILED=$((TESTS_FAILED + 1))
    return
  fi
  if [[ -n "$expected_pattern" ]] && ! grep -qF "$expected_pattern" <<< "$output"; then
    echo "[FAIL] $name — output missing expected text: $expected_pattern"
    echo "$output"
    TESTS_FAILED=$((TESTS_FAILED + 1))
    return
  fi
  echo "[PASS] $name"
  TESTS_PASSED=$((TESTS_PASSED + 1))
}

echo "=== Running init.sh Test Suite ==="

# 1. Live repository passes when invoked from an external working directory
run_case "test_live_repository_passes_from_external_cwd" 0 "Result: PASSED (all critical checks succeeded)" \
  bash -c 'cd "$1" && bash "$2"' _ "$TMP_ROOT" "$INIT_SCRIPT"

# 2. Help flag prints usage and exits 0
run_case "test_help_flag_exits_zero" 0 "Usage: bash init.sh [target-dir]" \
  bash "$INIT_SCRIPT" --help

# 3. Extra arguments fail cleanly
run_case "test_too_many_args_fails" 1 "[FAIL] Too many arguments." \
  bash "$INIT_SCRIPT" "$TMP_ROOT" "$TMP_ROOT"

# 4. Missing target directory fails cleanly
run_case "test_missing_target_dir_fails" 1 "[MISSING] Target directory does not exist:" \
  bash "$INIT_SCRIPT" "$TMP_ROOT/nonexistent-dir"

# 5. Valid minimal fixture passes
FIXTURE_VALID="$TMP_ROOT/valid"
create_valid_fixture "$FIXTURE_VALID"
run_case "test_valid_fixture_passes" 0 "Passed: 23 | Failed: 0 | Skipped: 1" \
  bash "$INIT_SCRIPT" "$FIXTURE_VALID"

# 6. Missing required file (.gitignore) fails
FIXTURE_MISSING_FILE="$TMP_ROOT/missing-file"
create_valid_fixture "$FIXTURE_MISSING_FILE"
rm -f "$FIXTURE_MISSING_FILE/.gitignore"
run_case "test_missing_required_file_fails" 1 "[MISSING] Required file not found: .gitignore" \
  bash "$INIT_SCRIPT" "$FIXTURE_MISSING_FILE"

# 7. Malformed feature_list.json fails
FIXTURE_BAD_JSON="$TMP_ROOT/bad-json"
create_valid_fixture "$FIXTURE_BAD_JSON"
printf '{invalid json\n' > "$FIXTURE_BAD_JSON/feature_list.json"
run_case "test_invalid_feature_list_json_fails" 1 "[FAIL] feature_list.json is not valid JSON" \
  bash "$INIT_SCRIPT" "$FIXTURE_BAD_JSON"

# 8. Missing evaluations/ directory fails
FIXTURE_NO_EVAL="$TMP_ROOT/no-eval"
create_valid_fixture "$FIXTURE_NO_EVAL"
rmdir "$FIXTURE_NO_EVAL/evaluations"
run_case "test_missing_evaluations_dir_fails" 1 "[MISSING] Required directory not found: evaluations/" \
  bash "$INIT_SCRIPT" "$FIXTURE_NO_EVAL"

# 9. Empty skills/ directory fails
FIXTURE_NO_SKILLS="$TMP_ROOT/no-skills"
create_valid_fixture "$FIXTURE_NO_SKILLS"
rm -f "$FIXTURE_NO_SKILLS/skills/sample-skill/SKILL.md"
run_case "test_empty_skills_dir_fails" 1 "[MISSING] skills/ directory exists but contains no skills/*/SKILL.md" \
  bash "$INIT_SCRIPT" "$FIXTURE_NO_SKILLS"

# 10. Fewer than 3 docs markdown files fails
FIXTURE_FEW_DOCS="$TMP_ROOT/few-docs"
create_valid_fixture "$FIXTURE_FEW_DOCS"
rm -f "$FIXTURE_FEW_DOCS/docs/RELIABILITY.md"
run_case "test_insufficient_docs_fails" 1 "[MISSING] docs/ expected at least 3 markdown files, found 2" \
  bash "$INIT_SCRIPT" "$FIXTURE_FEW_DOCS"

# 11. Missing tools/audit-harness.sh fails
FIXTURE_NO_AUDIT="$TMP_ROOT/no-audit"
create_valid_fixture "$FIXTURE_NO_AUDIT"
rm -f "$FIXTURE_NO_AUDIT/tools/audit-harness.sh"
run_case "test_missing_audit_script_fails" 1 "[MISSING] Required script not found: tools/audit-harness.sh" \
  bash "$INIT_SCRIPT" "$FIXTURE_NO_AUDIT"

# 12. CRLF line endings in shell script fails
FIXTURE_CRLF="$TMP_ROOT/crlf-script"
create_valid_fixture "$FIXTURE_CRLF"
printf '#!/usr/bin/env bash\r\nexit 0\r\n' > "$FIXTURE_CRLF/tools/audit-harness.sh"
chmod +x "$FIXTURE_CRLF/tools/audit-harness.sh"
run_case "test_crlf_script_fails" 1 "[FAIL] Script tools/audit-harness.sh contains CRLF line endings (expected LF)" \
  bash "$INIT_SCRIPT" "$FIXTURE_CRLF"

# 13. Non-executable shell script fails
FIXTURE_NO_EXEC="$TMP_ROOT/non-exec-script"
create_valid_fixture "$FIXTURE_NO_EXEC"
printf 'echo no-shebang\n' > "$FIXTURE_NO_EXEC/tools/audit-harness.sh"
chmod 644 "$FIXTURE_NO_EXEC/tools/audit-harness.sh"
run_case "test_non_executable_script_fails" 1 "[FAIL] Script tools/audit-harness.sh is not executable" \
  bash "$INIT_SCRIPT" "$FIXTURE_NO_EXEC"

# 14. Node.js fixture with passing check & build scripts passes
FIXTURE_NODE_PASS="$TMP_ROOT/node-pass"
create_valid_fixture "$FIXTURE_NODE_PASS"
cat > "$FIXTURE_NODE_PASS/package.json" <<'EOF'
{
  "name": "init-pass-fixture",
  "version": "1.0.0",
  "scripts": {
    "check": "node -e \"process.exit(0)\"",
    "build": "node -e \"process.exit(0)\""
  }
}
EOF
run_case "test_node_project_passing_scripts" 0 "Passed: 27 | Failed: 0 | Skipped: 0" \
  bash "$INIT_SCRIPT" "$FIXTURE_NODE_PASS"

# 15. Node.js fixture with failing check script fails
FIXTURE_NODE_FAIL="$TMP_ROOT/node-fail"
create_valid_fixture "$FIXTURE_NODE_FAIL"
cat > "$FIXTURE_NODE_FAIL/package.json" <<'EOF'
{
  "name": "init-fail-fixture",
  "version": "1.0.0",
  "scripts": {
    "check": "node -e \"process.exit(1)\""
  }
}
EOF
run_case "test_node_project_failing_check_fails" 1 "[FAIL] npm run check failed" \
  bash "$INIT_SCRIPT" "$FIXTURE_NODE_FAIL"

# 16. Node.js fixture with malformed package.json fails
FIXTURE_NODE_BAD_JSON="$TMP_ROOT/node-bad-json"
create_valid_fixture "$FIXTURE_NODE_BAD_JSON"
printf '{not valid json\n' > "$FIXTURE_NODE_BAD_JSON/package.json"
run_case "test_node_project_invalid_package_json_fails" 1 "[FAIL] package.json is not valid JSON" \
  bash "$INIT_SCRIPT" "$FIXTURE_NODE_BAD_JSON"

echo ""
echo "=== Test Summary ==="
echo "Passed: $TESTS_PASSED | Failed: $TESTS_FAILED"
if [[ "$TESTS_FAILED" -gt 0 ]]; then
  exit 1
fi
exit 0
