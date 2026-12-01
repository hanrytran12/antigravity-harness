# Product Specification

> Generic product template. Customize this document before starting Feature 1 in `feature_list.json`.

## What Is This?

`[Describe the product, target users, and the core problem it solves in 2-3 concise sentences.]`

This template currently houses a reusable Antigravity + Neon engineering harness with a 6-subsystem structure and an enforced Maker-Checker quality loop.

## Core Features

Replace these placeholders with scoped features mirrored in `feature_list.json`:

1. **`[feature-one]`**: `[Describe user-visible behavior and acceptance criteria]`
2. **`[feature-two]`**: `[Describe user-visible behavior and acceptance criteria]`
3. **`[feature-three]`**: `[Describe user-visible behavior and acceptance criteria]`

## User Interface

- **Surface**: `[CLI / HTTP API / Web UI / Library placeholder]`
- **Primary Workflows**:
  - `[Workflow 1: user input -> system behavior -> observable output]`
  - `[Workflow 2: error handling and recovery UX]`
- **Accessibility / Ergonomics**: `[Define expected CLI flags, API contracts, or UI standards]`

## Constraints

- **Stack**: TypeScript (strict mode) on Node.js.
- **Code Quality**: Named exports only, `kebab-case` file names, no unexplained `any`, strictly under 200 lines per file.
- **Scope Discipline**: Implement one feature at a time from `feature_list.json`.
- **Quality Gate**: Every feature must pass independent Evaluator verification before being marked `"pass"`.
- **Security**: No committed secrets, no unvalidated external input, no unsafe shell interpolation.

## Performance Targets

Customize these targets to match your application domain:

| Metric | Target | Measurement Method |
|--------|--------|--------------------|
| Cold startup time | `[e.g., < 500 ms]` | Startup benchmark script |
| Core operation latency (p95) | `[e.g., < 100 ms]` | Automated benchmark suite |
| Peak memory usage | `[e.g., < 256 MB]` | Runtime profiler |
| Test suite runtime | `[e.g., < 30 s]` | `npm test` execution time |
