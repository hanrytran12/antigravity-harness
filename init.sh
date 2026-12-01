#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PASS=0
FAIL=0
SKIP=0

check_file() {
  local filepath="$1"
  if [[ -f "$filepath" ]]; then
    echo "[OK] Found $filepath"
    PASS=$((PASS + 1))
  else
    echo "[MISSING] Required file not found: $filepath"
    FAIL=$((FAIL + 1))
  fi
}

has_npm_script() {
  local script_name="$1"
  if command -v node >/dev/null 2>&1; then
    node -e "const p=JSON.parse(require('fs').readFileSync(0,'utf8')); process.exit(p.scripts && p.scripts['${script_name}'] ? 0 : 1)" < package.json 2>/dev/null
  elif command -v jq >/dev/null 2>&1; then
    jq -e ".scripts.\"${script_name}\" != null" package.json >/dev/null 2>&1
  else
    grep -q "\"${script_name}\"[[:space:]]*:" package.json 2>/dev/null
  fi
}

echo "=== Harness Initialization Check ==="
echo "Repository root: $SCRIPT_DIR"
echo ""

echo "--- 1. Checking required harness files ---"
REQUIRED_FILES=(
  "AGENTS.md"
  "ANTIGRAVITY.md"
  "feature_list.json"
  "progress.md"
  "session-handoff.md"
  "clean-state-checklist.md"
  "evaluator-rubric.md"
  "quality-document.md"
  "maker-prompt.md"
  "checker-prompt.md"
  "loop-state.md"
  "docs/ARCHITECTURE.md"
  "docs/PRODUCT.md"
  "docs/RELIABILITY.md"
)

for f in "${REQUIRED_FILES[@]}"; do
  check_file "$f"
done

if [[ -d "evaluations" ]]; then
  echo "[OK] Found evaluations/ directory"
  PASS=$((PASS + 1))
else
  echo "[MISSING] Required directory not found: evaluations/"
  FAIL=$((FAIL + 1))
fi

DOCS_COUNT=0
for doc in docs/*.md; do
  if [[ -f "$doc" ]]; then
    DOCS_COUNT=$((DOCS_COUNT + 1))
  fi
done
if [[ "$DOCS_COUNT" -ge 3 ]]; then
  echo "[OK] docs/ contains $DOCS_COUNT markdown files"
  PASS=$((PASS + 1))
else
  echo "[MISSING] docs/ expected at least 3 markdown files, found $DOCS_COUNT"
  FAIL=$((FAIL + 1))
fi

echo ""
echo "--- 2. Checking skills/ directory ---"
if [[ -d "skills" ]]; then
  SKILL_COUNT=0
  for skill_file in skills/*/SKILL.md; do
    if [[ -f "$skill_file" ]]; then
      SKILL_COUNT=$((SKILL_COUNT + 1))
    fi
  done
  if [[ "$SKILL_COUNT" -ge 1 ]]; then
    echo "[OK] skills/ directory exists with $SKILL_COUNT skill(s)"
    PASS=$((PASS + 1))
  else
    echo "[MISSING] skills/ directory exists but contains no skills/*/SKILL.md"
    FAIL=$((FAIL + 1))
  fi
else
  echo "[MISSING] skills/ directory not found"
  FAIL=$((FAIL + 1))
fi

echo ""
echo "--- 3. Checking Node.js project setup ---"
if [[ -f "package.json" ]]; then
  echo "[INFO] package.json found; running npm install..."
  if npm install; then
    echo "[OK] npm install succeeded"
    PASS=$((PASS + 1))
  else
    echo "[FAIL] npm install failed"
    FAIL=$((FAIL + 1))
  fi

  if has_npm_script "check"; then
    echo "[INFO] Running npm run check..."
    if npm run check; then
      echo "[OK] npm run check succeeded"
      PASS=$((PASS + 1))
    else
      echo "[FAIL] npm run check failed"
      FAIL=$((FAIL + 1))
    fi
  else
    echo "[SKIP] npm script 'check' not defined in package.json"
    SKIP=$((SKIP + 1))
  fi

  if has_npm_script "build"; then
    echo "[INFO] Running npm run build..."
    if npm run build; then
      echo "[OK] npm run build succeeded"
      PASS=$((PASS + 1))
    else
      echo "[FAIL] npm run build failed"
      FAIL=$((FAIL + 1))
    fi
  else
    echo "[SKIP] npm script 'build' not defined in package.json"
    SKIP=$((SKIP + 1))
  fi
else
  echo "[SKIP] No package.json found (generic harness template) — skipping npm install/check/build"
  SKIP=$((SKIP + 1))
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
