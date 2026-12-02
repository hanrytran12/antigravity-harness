# Plan: cli-scaffold-packaging

## Objective
Package `antigravity-harness` for clean `npm install -D github:hanrytran12/antigravity-harness` adoption and expose `harness scaffold [target-dir] [--name <project>] [--force]` so new or existing projects adopt Harness V2 without colliding with application `src/`.

## Acceptance Criteria
- `package.json` configures `"prepare": "npm run build"` and a `"files"` allowlist shipping compiled `dist/src/**` and required scaffold templates/scripts while excluding `tests/`, `evaluations/`, `.harness/`, and `plans/`.
- `harness scaffold [target-dir] [--name <project>] [--force]` generates/adapts a clean, contradiction-free Harness V2 structure (`npx harness` commands, `< 200` lines, pure LF, `0o755` POSIX `.sh` scripts), preserves existing user files, merges `.gitignore` non-destructively, and rejects symlink escapes before writing any file.
- `tools/ci-verify.sh` resolves `node_modules/antigravity-harness/dist/src/cli/index.js` in consumer repos and runs fail-closed mandatory CI checks cleanly without requiring internal harness-only shell test scripts.
- Documentation (`README.md`, `docs/ARCHITECTURE.md`, `docs/PRODUCT.md`, `skills/harness-creator/SKILL.md`) stays aligned (`17` CLI commands, `< 200` lines, pure LF), and automated tests (`tests/project-scaffolder.test.ts`, `tests/scaffold-verification.test.ts`) verify CLI scaffolding, adoption, security containment, and real `npm pack` + `npm install -D` + `npx harness scaffold .` end-to-end.

## Planned Files
- `plans/cli-scaffold-packaging.md`
- `package.json`
- `tools/ci-verify.sh`
- `src/runtime/scaffold-templates.ts`
- `src/runtime/scaffold-helpers.ts`
- `src/runtime/project-scaffolder.ts`
- `src/cli/index.ts`
- `src/cli/commands.ts`
- `src/cli/query-commands.ts`
- `README.md`
- `docs/ARCHITECTURE.md`
- `docs/PRODUCT.md`
- `skills/harness-creator/SKILL.md`
- `quality-document.md`
- `tests/project-scaffolder.test.ts`
- `tests/project-scaffolder-ci.test.ts`
- `tests/scaffold-verification.test.ts`
