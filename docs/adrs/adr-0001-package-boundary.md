# Architectural Decision Record (ADR)

## Title

Asset Pipeline Package Boundary

---

## Status

- Proposed
- Date: 2026-05-27
- Version: 1.0

---

## Tags

assets, ai, pipeline, package-boundary

---

## Context

The unified AI asset pipeline needs stable package boundaries so local seed assets and AI-generated assets use one governed lifecycle without mixing contracts, processing, review, and MCP responsibilities.

---

## Decision

Keep state transition policy and pipeline orchestration contracts separate from processing and review implementations.

---

## Runtime validation and rollout (#2)

`@plasius/asset-contracts` supplies the shared flag, adapter type and guard,
and frozen job states. This package defines legal edges and verifies each plan
before returning it. A processing-only retry can explicitly omit approval and
keep its two milestones, but it cannot introduce a new edge or authorize
promotion. The host remains responsible for approval evidence and permissions.
See the [public contract](../../README.md#pipeline-plans-and-transitions).

The backend evaluates `asset.pipeline.unified-ai-assets.enabled` before
adopting the unified pipeline. Enable it to use validated plans. Disable it
to stop new unified work and verify that the backend leaves existing immutable
records and asset bytes untouched. Validation applies whenever these helpers
are called. This change introduces no new capability or flag.

## Alternatives Considered

- Keep this responsibility inside plasius-ltd-site only: rejected because the contracts need to be reusable across backend, CI, MCP, and runtime consumers.
- Merge all asset pipeline responsibilities into one package: rejected because it would couple contracts, orchestration, processing, review, and MCP service surfaces.

---

## Consequences

- The package has a narrow public API and can evolve independently.
- Additional integration packages will compose these contracts rather than reimplement them.
- Follow-up tasks must wire package publishing and repository creation through approved workflows.

---

## Related Decisions

- plasius-ltd-site ADR 0069: Use a Unified AI Asset Pipeline with Dedicated Asset Packages
