# ADR-0002: The database constraint is the concurrency guard; no check-then-insert

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

Two requests for the same (tenant, doctor, slot) can arrive at the same time, on different
connections, possibly on different application instances. A "check availability, then insert"
sequence is a **time-of-check to time-of-use (TOCTOU)** race: both checks see the slot free, both
inserts proceed.

## Decision

- Enforce the invariant with the **partial unique index**
  `unique_active_appointment ON (tenant_id, doctor_id, scheduled_at) WHERE status = 'scheduled'`.
- The service does **not** pre-check availability. It inserts and translates the specific
  violation (SQLSTATE `23505` on that constraint name) into a domain `SlotUnavailableError` → 409.
- Isolation level stays at PostgreSQL's default, `READ COMMITTED`; the index provides the
  guarantee regardless of isolation level.

## Alternatives considered

| Option | Verdict |
|---|---|
| Check-then-insert in the app | Unsafe under concurrency (the race this ADR exists to avoid). A pre-check also adds a round trip and still has to handle the violation, so it buys nothing. |
| In-process mutex / lock | Only works with one process. Breaks with two instances or a restart in the middle. |
| `SELECT ... FOR UPDATE` | Locks existing rows; the problem is a row that does **not exist yet**. Nothing to lock. |
| `SERIALIZABLE` isolation | Correct, but turns conflicts into `40001` serialization failures that need retry loops, and still needs careful predicate reads. Heavier than the problem. |
| Advisory lock on `hash(tenant, doctor, slot)` | Works, but it is a convention every writer must remember; the index is enforced for every writer, including manual SQL and future services. |
| `EXCLUDE USING gist` with `tstzrange` | The right tool **when appointments have variable duration** (range overlap). Overkill for fixed slots. Documented as the evolution path. |

## Consequences

- Correctness holds for any number of app instances and any client, because the guarantee lives in
  the one shared component.
- The error mapping must check the **constraint name**, not just the SQLSTATE, or a primary-key
  collision (a real bug) would surface as a friendly 409.
- Tests must prove the mechanism with real PostgreSQL, including a barrier-coordinated transaction
  test ([testing-strategy.md §6.2](../testing-strategy.md)).
- The partial predicate makes cancellation release the slot without deleting history.

## Interview answer (30 s)

"Availability checks in application code are a TOCTOU race: two requests can both see a free slot.
So the invariant lives in PostgreSQL as a partial unique index on tenant, doctor and time, limited
to scheduled rows. I don't even pre-check; I insert and map the specific unique violation to a 409.
It holds across any number of instances, and I proved it with a test that holds one transaction
open, verifies the second insert is blocked on it, then commits and asserts the second gets the
violation."
