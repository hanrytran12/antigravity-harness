#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: bash init.sh [target-dir]"
  exit 0
fi
if [[ "$#" -gt 1 ]]; then
  echo "[FAIL] Too many arguments. Usage: bash init.sh [target-dir]" >&2
  exit 1
fi

TARGET_DIR="${1:-$SCRIPT_DIR}"
if [[ ! -d "$TARGET_DIR" ]]; then
  echo "[MISSING] Target directory does not exist: $TARGET_DIR"
  exit 1
fi
TARGET_DIR="$(cd "$TARGET_DIR" && pwd)"
cd "$TARGET_DIR"

PASS=0; FAIL=0; SKIP=0
ok()   { echo "[OK] $1"; PASS=$((PASS + 1)); }
fail() { echo "[FAIL] $1"; FAIL=$((FAIL + 1)); }
miss() { echo "[MISSING] $1"; FAIL=$((FAIL + 1)); }
skip() { echo "[SKIP] $1"; SKIP=$((SKIP + 1)); }

check_file() {
  if [[ -f "$1" ]]; then ok "Found $1"; else miss "Required file not found: $1"; fi
}

has_crlf() {
  local cr_count
  cr_count="$(LC_ALL=C tr -cd '\r' < "$1" | wc -c | tr -d '[:space:]')"
  [[ "$cr_count" -gt 0 ]]
}

check_script() {
  local filepath="$1"
  if [[ ! -f "$filepath" ]]; then
    miss "Required script not found: $filepath"
    return
  fi
  if [[ -x "$filepath" ]]; then
    ok "Script $filepath exists and is executable"
  else
    fail "Script $filepath is not executable"
  fi
  if has_crlf "$filepath"; then
    fail "Script $filepath contains CRLF line endings (expected LF)"
  else
    ok "Script $filepath uses LF line endings"
  fi
}

find_python() {
  if command -v python3 >/dev/null 2>&1 && python3 --version >/dev/null 2>&1; then
    echo "python3"
  elif command -v python >/dev/null 2>&1 && python --version >/dev/null 2>&1; then
    echo "python"
  fi
}

validate_json() {
  local file="$1" py_bin=""
  if command -v node >/dev/null 2>&1; then
    node -e 'JSON.parse(require("fs").readFileSync(0, "utf8"))' < "$file" >/dev/null 2>&1
  elif command -v jq >/dev/null 2>&1; then
    jq empty "$file" >/dev/null 2>&1
  else
    py_bin="$(find_python)"
    [[ -n "$py_bin" ]] && "$py_bin" -c 'import json, sys; json.load(sys.stdin)' < "$file" >/dev/null 2>&1
  fi
}

has_npm_script() {
  local script_name="$1" py_bin=""
  if command -v node >/dev/null 2>&1; then
    node -e 'const p=JSON.parse(require("fs").readFileSync(0,"utf8")); const k=process.argv[1]; process.exit(p.scripts && typeof p.scripts[k]==="string" && p.scripts[k].trim()!=="" ? 0 : 1)' "$script_name" < package.json 2>/dev/null
  elif command -v jq >/dev/null 2>&1; then
    jq -e --arg name "$script_name" '(.scripts[$name] | type == "string") and ((.scripts[$name] | gsub("^\\s+|\\s+$"; "")) != "")' package.json >/dev/null 2>&1
  else
    py_bin="$(find_python)"
    [[ -n "$py_bin" ]] && "$py_bin" -c 'import json, sys; p=json.load(sys.stdin); v=(p.get("scripts") or {}).get(sys.argv[1]); sys.exit(0 if isinstance(v, str) and v.strip() else 1)' "$script_name" < package.json 2>/dev/null
  fi
}

run_npm_script() {
  local script_name="$1"
  if has_npm_script "$script_name"; then
    echo "[INFO] Running npm run $script_name..."
    if npm run "$script_name"; then
      ok "npm run $script_name succeeded"
    else
      fail "npm run $script_name failed"
    fi
  else
    skip "npm script '$script_name' not defined in package.json"
  fi
}

echo "=== Harness Initialization Check ==="
echo "Repository root: $TARGET_DIR"
echo ""

echo "--- 1. Checking required harness files ---"
REQUIRED_FILES=(
  "AGENTS.md" "ANTIGRAVITY.md" "feature_list.json" "progress.md"
  "session-handoff.md" "clean-state-checklist.md" "evaluator-rubric.md"
  "quality-document.md" "maker-prompt.md" "checker-prompt.md" "loop-state.md"
  "docs/ARCHITECTURE.md" "docs/PRODUCT.md" "docs/RELIABILITY.md" ".gitignore"
)
for f in "${REQUIRED_FILES[@]}"; do
  check_file "$f"
done

if [[ -f "feature_list.json" ]]; then
  if validate_json "feature_list.json"; then
    ok "feature_list.json is valid JSON"
  else
    fail "feature_list.json is not valid JSON"
  fi
fi

if [[ -d "evaluations" ]]; then
  ok "Found evaluations/ directory"
else
  miss "Required directory not found: evaluations/"
fi

DOCS_COUNT=0
for doc in docs/*.md; do
  if [[ -f "$doc" ]]; then DOCS_COUNT=$((DOCS_COUNT + 1)); fi
done
if [[ "$DOCS_COUNT" -ge 3 ]]; then
  ok "docs/ contains $DOCS_COUNT markdown files"
else
  miss "docs/ expected at least 3 markdown files, found $DOCS_COUNT"
fi

echo ""
echo "--- 2. Checking required harness scripts ---"
check_script "init.sh"
check_script "tools/audit-harness.sh"

echo ""
echo "--- 3. Checking skills/ directory ---"
if [[ -d "skills" ]]; then
  SKILL_COUNT=0
  for skill_file in skills/*/SKILL.md; do
    if [[ -f "$skill_file" ]]; then SKILL_COUNT=$((SKILL_COUNT + 1)); fi
  done
  if [[ "$SKILL_COUNT" -ge 1 ]]; then
    ok "skills/ directory exists with $SKILL_COUNT skill(s)"
  else
    miss "skills/ directory exists but contains no skills/*/SKILL.md"
  fi
else
  miss "skills/ directory not found"
fi

echo ""
echo "--- 4. Checking Node.js project setup ---"
if [[ -f "package.json" ]]; then
  if validate_json "package.json"; then
    ok "package.json is valid JSON"
    echo "[INFO] package.json found; running npm install..."
    if npm install; then ok "npm install succeeded"; else fail "npm install failed"; fi
    run_npm_script "check"
    run_npm_script "build"
  else
    fail "package.json is not valid JSON"
  fi
else
  skip "No package.json found (generic harness template) — skipping npm install/check/build"
fi

echo ""
echo "=== Summary ==="
echo "Passed: $PASS | Failed: $FAIL | Skipped: $SKIP"
if [[ "$FAIL" -gt 0 ]]; then
  echo "Result: FAILED ($FAIL critical check(s) failed)"
  exit 1
fi
echo "Result: PASSED (all critical checks succeeded)"
exit 0
