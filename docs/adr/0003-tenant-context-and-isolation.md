# ADR-0003: Tenant context from a trusted adapter; isolation enforced in every query

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

Tenants share one database. The unique index does not isolate tenants; it only prevents
duplicates. Isolation depends on (a) knowing the caller's tenant from a trustworthy source and (b)
never executing a query without that tenant in its predicate.

## Decision

1. **Source of truth for the tenant:** an `AuthAdapter` in the HTTP layer resolves `tenantId` from
   the request. The MVP ships only a **test adapter**: a static, injected map of opaque bearer tokens
   to tenant IDs. A client-chosen `X-Tenant-Id` header is **not** used, because it would let any
   client claim any tenant.
2. **Fail closed:** unresolvable identity → `401 UNAUTHENTICATED`.
3. **Test mode is explicit:** the test adapter and the fixed clock (`FIXED_NOW`) are only accepted
   when `APP_ENV=test`. Configured outside test mode, the server refuses to start.
4. **Every repository method takes `tenantId` as a required parameter**, and every SQL statement
   includes `tenant_id = $n`. There is no tenant-less lookup method.
5. **Indistinguishable not-found:** another tenant's appointment produces the same 404 body as a
   nonexistent ID.
6. `tenant_id` is never accepted in request bodies and never returned in responses.

## Alternatives considered

| Option | Verdict |
|---|---|
| Trust an `X-Tenant-Id` header | Equivalent to no isolation in production. Acceptable only behind a gateway that sets it after verifying identity, which is out of scope. |
| `403 Forbidden` for cross-tenant access | Confirms the ID exists in some tenant: an enumeration oracle. |
| PostgreSQL Row-Level Security (RLS) | Strong **defense in depth**: the DB itself filters by `current_setting('app.tenant_id')`. Deferred: it needs per-request `SET LOCAL` inside a transaction, a non-owner DB role, and pooling care. Documented as the next hardening step. |
| Schema-per-tenant / database-per-tenant | Stronger isolation, much higher operational cost (migrations × tenants, connection counts). Not justified for this scope. |

## Consequences

- Isolation is an application-level guarantee in the MVP; it is only as good as the tests. Hence:
  cross-tenant negative tests at integration **and** E2E level, plus a mutation check that removes
  the filter and expects failures.
- Moving to real identity later only replaces the adapter; the service and repository signatures
  already carry `tenantId`.

## Interview answer (30 s)

"The tenant never comes from something the client can freely choose. An auth adapter resolves it
from a credential; in this project it's a test-token adapter that only works in test mode and fails
closed with a 401. Every repository method requires the tenant ID, so a tenant-less query can't
even be written, and cross-tenant access returns the exact same 404 as a missing ID so it can't be
used to probe. The next hardening step is PostgreSQL Row-Level Security as a second line of
defense."
