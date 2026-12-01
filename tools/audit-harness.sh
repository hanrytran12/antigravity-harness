#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="${1:-.}"

if [[ ! -d "$TARGET_DIR" ]]; then
  echo "[MISSING] Target directory does not exist: $TARGET_DIR"
  exit 1
fi

PASS=0
FAIL=0

ok() {
  echo "  [OK] $1"
  PASS=$((PASS + 1))
}

missing() {
  echo "  [MISSING] $1"
  FAIL=$((FAIL + 1))
}

check_file() {
  local rel="$1"
  local label="${2:-$1 exists}"
  if [[ -f "$TARGET_DIR/$rel" ]]; then
    ok "$label"
  else
    missing "$label ($rel)"
  fi
}

check_grep() {
  local rel="$1"
  local pattern="$2"
  local label="$3"
  if [[ -f "$TARGET_DIR/$rel" ]] && grep -qiE "$pattern" "$TARGET_DIR/$rel"; then
    ok "$label"
  else
    missing "$label"
  fi
}

validate_json() {
  local file="$1"
  if command -v jq >/dev/null 2>&1; then
    jq empty "$file" >/dev/null 2>&1
  elif command -v node >/dev/null 2>&1; then
    node -e "JSON.parse(require('fs').readFileSync(0, 'utf8'))" < "$file" >/dev/null 2>&1
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import json, sys; json.load(sys.stdin)" < "$file" >/dev/null 2>&1
  elif command -v python >/dev/null 2>&1; then
    python -c "import json, sys; json.load(sys.stdin)" < "$file" >/dev/null 2>&1
  else
    return 1
  fi
}

has_pending_features() {
  local file="$1"
  if command -v jq >/dev/null 2>&1; then
    local count
    count="$(jq '[.features[] | select(.status == "pending")] | length' "$file" 2>/dev/null || echo 0)"
    [[ "$count" -gt 0 ]]
  elif command -v node >/dev/null 2>&1; then
    node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); const n=(d.features||[]).filter(f=>f.status==='pending').length; process.exit(n>0?0:1)" < "$file" >/dev/null 2>&1
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import json, sys; d=json.load(sys.stdin); sys.exit(0 if any(f.get('status')=='pending' for f in d.get('features',[])) else 1)" < "$file" >/dev/null 2>&1
  else
    grep -q '"status"[[:space:]]*:[[:space:]]*"pending"' "$file"
  fi
}

echo "=== Harness Audit (6 Subsystems) ==="
echo "Target: $TARGET_DIR"
echo ""

echo "[1/6] Instructions"
check_file "AGENTS.md" "AGENTS.md exists"
check_grep "AGENTS.md" "startup rules" "AGENTS.md has startup rules"
check_grep "AGENTS.md" "definition of done" "AGENTS.md has definition of done"
check_grep "AGENTS.md" "maker-checker" "AGENTS.md has maker-checker section"
check_file "ANTIGRAVITY.md" "ANTIGRAVITY.md exists"
check_file "docs/ARCHITECTURE.md" "docs/ARCHITECTURE.md exists"
check_file "docs/PRODUCT.md" "docs/PRODUCT.md exists"
check_file "docs/RELIABILITY.md" "docs/RELIABILITY.md exists"

echo ""
echo "[2/6] State"
if [[ -f "$TARGET_DIR/feature_list.json" ]] && validate_json "$TARGET_DIR/feature_list.json"; then
  ok "feature_list.json exists and is valid JSON"
else
  missing "feature_list.json valid JSON"
fi
check_file "progress.md" "progress.md exists"
check_file "session-handoff.md" "session-handoff.md exists"
check_file "loop-state.md" "loop-state.md exists"

echo ""
echo "[3/6] Verification"
if [[ -x "$TARGET_DIR/init.sh" ]]; then
  ok "init.sh exists and is executable"
else
  missing "init.sh executable"
fi
check_file "clean-state-checklist.md" "clean-state-checklist.md exists"
check_file "evaluator-rubric.md" "evaluator-rubric.md exists"

echo ""
echo "[4/6] Scope"
if [[ -f "$TARGET_DIR/feature_list.json" ]] && has_pending_features "$TARGET_DIR/feature_list.json"; then
  ok "feature_list.json has pending features"
else
  missing "feature_list.json has pending features"
fi
check_grep "AGENTS.md" "one feature at a time" "AGENTS.md mentions 'one feature at a time'"

echo ""
echo "[5/6] Session Lifecycle"
check_file "init.sh" "init.sh exists"
check_file "clean-state-checklist.md" "clean-state-checklist.md exists"
check_grep "session-handoff.md" "loop state" "session-handoff.md has Loop State section"

echo ""
echo "[6/6] Maker-Checker Loop"
check_file "maker-prompt.md" "maker-prompt.md exists"
check_file "checker-prompt.md" "checker-prompt.md exists"
if [[ -d "$TARGET_DIR/evaluations" ]]; then
  ok "evaluations/ directory exists for immutable evaluation reports"
else
  missing "evaluations/ directory"
fi
check_grep "AGENTS.md" "pending-review" "AGENTS.md mentions 'pending-review'"
check_grep "AGENTS.md" "evaluator" "AGENTS.md mentions 'evaluator'"

echo ""
echo "=== Audit Summary ==="
echo "Passed: $PASS | Failed: $FAIL"

if [[ "$FAIL" -gt 0 ]]; then
  echo "Audit Result: FAILED ($FAIL issue(s) found)"
  exit 1
fi

echo "Audit Result: PASSED (all 6 subsystems verified)"
exit 0
