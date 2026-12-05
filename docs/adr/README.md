# Architecture Decision Records

Each ADR records one decision: the context that forced it, what was decided, the alternatives that
were rejected and why, the consequences accepted, and a 30-second version for interviews.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-node-first-then-go-one-contract.md) | Node first, then Go, against one written contract + shared conformance suite | Accepted |
| [0002](0002-database-constraint-as-concurrency-guard.md) | Partial unique index is the concurrency guard; no check-then-insert | Accepted |
| [0003](0003-tenant-context-and-isolation.md) | Tenant from a trusted adapter; tenant ID required in every query; 404 for cross-tenant | Accepted |
| [0004](0004-idempotent-cancellation.md) | Cancellation as an atomic compare-and-set | Accepted (notice on first cancel: adopted default D2) |
| [0005](0005-best-effort-notification-after-commit.md) | Notify after commit, best-effort; outbox as evolution | Accepted |
| [0006](0006-real-postgres-in-integration-fakes-in-unit.md) | Fakes for unit, Testcontainers PostgreSQL for integration, no fallback | Accepted |
| [0007](0007-shared-sql-migrations.md) | One plain-SQL migrations directory for both stacks | Accepted (tool: dbmate, verified for Node, Go and conformance; Linux checked at M7) |
| [0008](0008-timestamp-and-slot-contract.md) | UTC, ms precision, fixed output format, 15-min slot grid | Accepted (grid: adopted default D1) |
| [0009](0009-http-frameworks.md) | Fastify for Node, `net/http` for Go | Accepted |
| [0010](0010-error-contract-and-envelope.md) | Stable error codes, uniform envelope, narrow error mapping | Accepted |

**Adopted default** means: the recommendation was written into the contract and implemented on 2026-12-05 for the
autonomous build (decisions D1–D3 in the [roadmap](../roadmap.md)); the author may still revert it. No ADR is
still **Proposed**.
