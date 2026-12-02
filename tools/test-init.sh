#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INIT_SCRIPT="$REPO_ROOT/init.sh"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT

TESTS_PASSED=0; TESTS_FAILED=0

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
  for f in "${files[@]}"; do printf '# fixture\n' > "$dir/$f"; done
  printf '{"project":"fixture","features":[]}\n' > "$dir/feature_list.json"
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
    echo "[FAIL] $name — expected exit $expected_exit, got $actual_exit"; echo "$output"
    TESTS_FAILED=$((TESTS_FAILED + 1)); return
  fi
  if [[ -n "$expected_pattern" ]] && ! grep -qF -- "$expected_pattern" <<< "$output"; then
    echo "[FAIL] $name — output missing expected text: $expected_pattern"; echo "$output"
    TESTS_FAILED=$((TESTS_FAILED + 1)); return
  fi
  echo "[PASS] $name"; TESTS_PASSED=$((TESTS_PASSED + 1))
}

echo "=== Running init.sh Test Suite ==="

# 1. Live repository passes read-only from external cwd
run_case "test_live_repository_passes_from_external_cwd" 0 "Result: PASSED (all critical checks succeeded)" \
  bash -c 'cd "$1" && bash "$2"' _ "$TMP_ROOT" "$INIT_SCRIPT"

# 2. CLI help, unknown flag, conflicting flags, empty target, too many args, missing dir
run_case "test_help_flag_exits_zero" 0 "Usage: bash init.sh [--setup|--verify-only] [target-dir]" bash "$INIT_SCRIPT" --help
run_case "test_unknown_option_fails" 1 "[FAIL] Unknown option: --bogus" bash "$INIT_SCRIPT" --bogus
run_case "test_conflicting_mode_flags_fail" 1 "[FAIL] Cannot combine --setup and --verify-only" bash "$INIT_SCRIPT" --setup --verify-only "$TMP_ROOT"
run_case "test_empty_target_arg_fails" 1 "[MISSING] Target directory does not exist:" bash "$INIT_SCRIPT" ""
run_case "test_too_many_args_fails" 1 "[FAIL] Too many arguments." bash "$INIT_SCRIPT" "$TMP_ROOT" "$TMP_ROOT"
run_case "test_missing_target_dir_fails" 1 "[MISSING] Target directory does not exist:" bash "$INIT_SCRIPT" "$TMP_ROOT/nonexistent-dir"

# 3. Valid generic fixture (default + --verify-only -> N/A: 1, Skipped: 0)
FX_VALID="$TMP_ROOT/valid"; create_valid_fixture "$FX_VALID"
run_case "test_valid_generic_fixture_marks_node_na" 0 "Passed: 23 | Failed: 0 | Skipped: 0 | N/A: 1" bash "$INIT_SCRIPT" "$FX_VALID"
run_case "test_verify_only_flag_passes" 0 "Passed: 23 | Failed: 0 | Skipped: 0 | N/A: 1" bash "$INIT_SCRIPT" --verify-only "$FX_VALID"

# 4. Core harness structural & JSON-object failure cases
FX_MISS="$TMP_ROOT/missing-file"; create_valid_fixture "$FX_MISS"; rm -f "$FX_MISS/.gitignore"
run_case "test_missing_required_file_fails" 1 "[MISSING] Required file not found: .gitignore" bash "$INIT_SCRIPT" "$FX_MISS"

FX_BAD_JSON="$TMP_ROOT/bad-json"; create_valid_fixture "$FX_BAD_JSON"; printf '{invalid json\n' > "$FX_BAD_JSON/feature_list.json"
run_case "test_invalid_feature_list_json_fails" 1 "[FAIL] feature_list.json is not a valid JSON object" bash "$INIT_SCRIPT" "$FX_BAD_JSON"

FX_ARR_JSON="$TMP_ROOT/arr-json"; create_valid_fixture "$FX_ARR_JSON"; printf '[]\n' > "$FX_ARR_JSON/feature_list.json"
run_case "test_non_object_feature_list_json_fails" 1 "[FAIL] feature_list.json is not a valid JSON object" bash "$INIT_SCRIPT" "$FX_ARR_JSON"

FX_NO_EVAL="$TMP_ROOT/no-eval"; create_valid_fixture "$FX_NO_EVAL"; rmdir "$FX_NO_EVAL/evaluations"
run_case "test_missing_evaluations_dir_fails" 1 "[MISSING] Required directory not found: evaluations/" bash "$INIT_SCRIPT" "$FX_NO_EVAL"

FX_NO_SKILLS="$TMP_ROOT/no-skills"; create_valid_fixture "$FX_NO_SKILLS"; rm -f "$FX_NO_SKILLS/skills/sample-skill/SKILL.md"
run_case "test_empty_skills_dir_fails" 1 "[MISSING] skills/ directory exists but contains no skills/*/SKILL.md" bash "$INIT_SCRIPT" "$FX_NO_SKILLS"

FX_FEW_DOCS="$TMP_ROOT/few-docs"; create_valid_fixture "$FX_FEW_DOCS"; rm -f "$FX_FEW_DOCS/docs/RELIABILITY.md"
run_case "test_insufficient_docs_fails" 1 "[MISSING] docs/ expected at least 3 markdown files, found 2" bash "$INIT_SCRIPT" "$FX_FEW_DOCS"

FX_NO_AUDIT="$TMP_ROOT/no-audit"; create_valid_fixture "$FX_NO_AUDIT"; rm -f "$FX_NO_AUDIT/tools/audit-harness.sh"
run_case "test_missing_audit_script_fails" 1 "[MISSING] Required script not found: tools/audit-harness.sh" bash "$INIT_SCRIPT" "$FX_NO_AUDIT"

FX_CRLF="$TMP_ROOT/crlf-script"; create_valid_fixture "$FX_CRLF"
printf '#!/usr/bin/env bash\r\nexit 0\r\n' > "$FX_CRLF/tools/audit-harness.sh"; chmod +x "$FX_CRLF/tools/audit-harness.sh"
run_case "test_crlf_script_fails" 1 "[FAIL] Script tools/audit-harness.sh contains CRLF line endings (expected LF)" bash "$INIT_SCRIPT" "$FX_CRLF"

FX_NO_EXEC="$TMP_ROOT/non-exec-script"; create_valid_fixture "$FX_NO_EXEC"
printf 'echo no-shebang\n' > "$FX_NO_EXEC/tools/audit-harness.sh"; chmod 644 "$FX_NO_EXEC/tools/audit-harness.sh"
run_case "test_non_executable_script_fails" 1 "[FAIL] Script tools/audit-harness.sh is not executable" bash "$INIT_SCRIPT" "$FX_NO_EXEC"

# 5. Node.js mandatory scripts, placeholder test, failing check, malformed & non-object package.json
FX_NODE_OK="$TMP_ROOT/node-pass"; create_valid_fixture "$FX_NODE_OK"
printf '{"name":"ok","version":"1.0.0","scripts":{"check":"node -e \\"process.exit(0)\\"","test":"node -e \\"process.exit(0)\\""}}\n' > "$FX_NODE_OK/package.json"
run_case "test_node_project_passing_mandatory_scripts" 0 "Passed: 26 | Failed: 0 | Skipped: 1 | N/A: 1" bash "$INIT_SCRIPT" "$FX_NODE_OK"

FX_NO_CHK="$TMP_ROOT/node-no-check"; create_valid_fixture "$FX_NO_CHK"
printf '{"name":"nocheck","version":"1.0.0","scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}\n' > "$FX_NO_CHK/package.json"
run_case "test_missing_mandatory_check_fails_closed" 1 "[FAIL] Mandatory npm script 'check' is missing or placeholder in package.json" bash "$INIT_SCRIPT" "$FX_NO_CHK"
run_case "test_placeholder_test_script_fails_closed" 1 "[FAIL] Mandatory npm script 'test' is missing or placeholder in package.json" bash "$INIT_SCRIPT" "$FX_NO_CHK"

FX_NODE_FAIL="$TMP_ROOT/node-fail"; create_valid_fixture "$FX_NODE_FAIL"
printf '{"name":"fail","version":"1.0.0","scripts":{"check":"node -e \\"process.exit(1)\\"","test":"node -e \\"process.exit(0)\\""}}\n' > "$FX_NODE_FAIL/package.json"
run_case "test_node_project_failing_check_fails" 1 "[FAIL] npm run check failed" bash "$INIT_SCRIPT" "$FX_NODE_FAIL"

FX_NODE_BAD="$TMP_ROOT/node-bad"; create_valid_fixture "$FX_NODE_BAD"; printf '{bad json\n' > "$FX_NODE_BAD/package.json"
run_case "test_node_project_invalid_package_json_fails" 1 "[FAIL] package.json is not a valid JSON object" bash "$INIT_SCRIPT" "$FX_NODE_BAD"

FX_NODE_NULL="$TMP_ROOT/node-null"; create_valid_fixture "$FX_NODE_NULL"; printf 'null\n' > "$FX_NODE_NULL/package.json"
run_case "test_non_object_package_json_fails" 1 "[FAIL] package.json is not a valid JSON object" bash "$INIT_SCRIPT" "$FX_NODE_NULL"

# 6. Declared deps: read-only verify vs explicit lockfile --setup (package-lock.json, npm-shrinkwrap.json, npm ci failure)
FX_DEPS="$TMP_ROOT/node-deps"; create_valid_fixture "$FX_DEPS"
printf '{"name":"deps","version":"1.0.0","devDependencies":{"fake-pkg":"1.0.0"},"scripts":{"check":"node -e \\"process.exit(0)\\"","test":"node -e \\"process.exit(0)\\""}}\n' > "$FX_DEPS/package.json"
run_case "test_verify_mode_does_not_install_when_node_modules_missing" 1 "node_modules/ is missing (run 'bash init.sh --setup')" bash "$INIT_SCRIPT" "$FX_DEPS"
run_case "test_setup_mode_fails_without_lockfile" 1 "--setup requires package-lock.json or npm-shrinkwrap.json" bash "$INIT_SCRIPT" --setup "$FX_DEPS"

MOCK_BIN="$TMP_ROOT/mock-bin"; mkdir -p "$MOCK_BIN"
cat > "$MOCK_BIN/npm" <<'EOF'
#!/usr/bin/env bash
if [[ "$1" == "ci" ]]; then
  [[ "${MOCK_CI_FAIL:-0}" == "1" ]] && { echo "mock-ci-fail" >&2; exit 1; }
  mkdir -p node_modules; echo "mock-npm-ci-ok"; exit 0
fi
if [[ "$1" == "install" ]]; then echo "FORBIDDEN_NPM_INSTALL" >&2; exit 99; fi
exit 0
EOF
chmod +x "$MOCK_BIN/npm"

printf '{"name":"deps","lockfileVersion":3}\n' > "$FX_DEPS/package-lock.json"
run_case "test_setup_mode_npm_ci_failure_fails" 1 "[FAIL] npm ci failed" \
  env MOCK_CI_FAIL=1 PATH="$MOCK_BIN:$PATH" bash "$INIT_SCRIPT" --setup "$FX_DEPS"
run_case "test_setup_mode_runs_lockfile_npm_ci" 0 "[OK] npm ci succeeded (lockfile-pinned)" \
  env PATH="$MOCK_BIN:$PATH" bash "$INIT_SCRIPT" --setup "$FX_DEPS"
run_case "test_verify_mode_never_invokes_npm_install_with_node_modules" 0 "[OK] node_modules/ present (read-only verification; npm install not executed)" \
  env PATH="$MOCK_BIN:$PATH" bash "$INIT_SCRIPT" "$FX_DEPS"

FX_SHRINK="$TMP_ROOT/node-shrink"; create_valid_fixture "$FX_SHRINK"
printf '{"name":"s","version":"1.0.0","dependencies":{"x":"1.0.0"},"scripts":{"check":"node -e \\"process.exit(0)\\"","test":"node -e \\"process.exit(0)\\""}}\n' > "$FX_SHRINK/package.json"
printf '{"name":"s","lockfileVersion":3}\n' > "$FX_SHRINK/npm-shrinkwrap.json"
run_case "test_setup_mode_accepts_npm_shrinkwrap" 0 "[OK] npm ci succeeded (lockfile-pinned)" \
  env PATH="$MOCK_BIN:$PATH" bash "$INIT_SCRIPT" --setup "$FX_SHRINK"

echo ""
echo "=== Test Summary ==="
echo "Passed: $TESTS_PASSED | Failed: $TESTS_FAILED"
if [[ "$TESTS_FAILED" -gt 0 ]]; then exit 1; fi
exit 0
