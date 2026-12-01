# Architecture

> Generic architecture template. Replace placeholder sections when initializing a concrete TypeScript/Node.js project.

## System Overview

- **Purpose**: `[Describe the system purpose and primary responsibilities here]`
- **Runtime**: Node.js (TypeScript strict mode, ESM/named exports)
- **Architectural Style**: Layered modular design with explicit dependency boundaries

## Layer Diagram

```text
+-------------------------------------------------------+
|                   [Your system here]                  |
|                                                       |
|  [Interface / API / CLI Layer]                        |
|               |                                       |
|               v                                       |
|  [Application / Use-Case Services Layer]              |
|               |                                       |
|               v                                       |
|  [Domain Models & Pure Business Logic Layer]          |
|               |                                       |
|               v                                       |
|  [Infrastructure / Storage / External Adapters Layer] |
+-------------------------------------------------------+
```

### Layer Boundary Rules
- Outer layers may depend on inner layers; inner layers must never import outer layers.
- Domain logic stays pure and free of framework or I/O dependencies.
- Cross-cutting concerns (logging, config, errors) live in a dedicated shared module.

## Data Flow

```text
[Client / Trigger]
    -> [Input Validation & Auth]
    -> [Application Service]
    -> [Domain Logic]
    -> [Persistence / External Adapter]
    -> [Structured Log + Response]
```

- `[Describe primary read/write paths, event flows, and error propagation here]`

## Storage Layout

- **Primary Data Store**: `[Database / file store / external API placeholder]`
- **Configuration**: Environment variables validated at startup (never committed; see `.gitignore`)
- **Harness State Files**: Root JSON/Markdown artifacts (`feature_list.json`, `progress.md`, `session-handoff.md`, `loop-state.md`) and immutable per-iteration reports in `evaluations/evaluation-report-<feature-id>-iter-<N>.md`

## Logging Strategy

- Emit structured JSON logs to `stdout`/`stderr` (see `docs/RELIABILITY.md` for schema).
- Include correlation/request IDs, service name, operation name, duration, and error context.
- Never log secrets, credentials, or raw PII.

## Maker-Checker Integration

The harness integrates independent verification directly into the development lifecycle:

1. **Generator (Maker)** operates on application source files and submits `evaluation-request.md` + `"pending-review"` status in `feature_list.json`.
2. **Evaluator (Checker)** reads architectural boundaries from this document, inspects diffs for layer violations, runs independent verification scripts, and records `PASS`/`FAIL` in `evaluations/evaluation-report-<feature-id>-iter-<N>.md`.
3. **Architecture Enforcement**: Any layer boundary violation, forbidden import, or file exceeding 200 lines triggers an Evaluator `FAIL` that loops back to the Maker until resolved.
