# ADR-0005: Best-effort notification after commit (outbox as the evolution path)

- **Status:** Accepted for the MVP
- **Date:** 2026-12-05

## Context

Creating an appointment has two effects: a database row and a confirmation request (email, in a
real system). They cannot be committed atomically: the database and the email provider are
different systems. There are four possible outcomes and only one ordering is acceptable:

| Order | DB fails | Notify fails |
|---|---|---|
| Notify, then insert | Patient told about an appointment that doesn't exist. **Unacceptable.** | — |
| Insert, then notify | No notification (correct, BR8). | Row exists, confirmation lost. Must not report "not created" (BR9). |

## Decision

1. Insert first; request the confirmation only after the insert returned successfully.
2. If the notifier fails, **catch, log with context (appointment ID, tenant ID, error), and return
   success** (`201`). The appointment *was* created; reporting failure would make clients retry and
   hit `409 SLOT_UNAVAILABLE` on their own booking.
3. The delivery guarantee is **at-most-once, best-effort**, and the README says so.
4. The notifier call is awaited (simple, deterministic in tests). A timeout around it is a
   documented improvement.

## Alternatives considered

| Option | Verdict |
|---|---|
| Fail the request if notification fails | Lies: the row exists. Causes retries that conflict with the client's own booking. |
| Roll back the insert if notification fails | Impossible to do correctly: the email may have been sent even though the call errored (timeout after delivery). |
| Fire-and-forget (don't await) | Hides errors, makes tests timing-dependent, loses work on shutdown. |
| **Transactional outbox** | The correct production design: insert the appointment **and** an `outbox` row in one transaction; a relay polls (`FOR UPDATE SKIP LOCKED`), sends, marks sent, retries with backoff. Gives **at-least-once** delivery; consumers dedupe by appointment ID. Deferred as an optional extension (spec §6 rule 9). |

## Consequences

- Confirmations can be lost when the provider is down. Acceptable for an educational MVP;
  explicitly not acceptable for production healthcare.
- Adopting the outbox later adds a transaction port to the application layer and a worker process;
  the service API does not change.

## Interview answer (30 s)

"The DB commit and the email can't be atomic, so I order them: persist first, notify after. If the
notification fails, I log it and still return 201, because the appointment exists and telling the
client otherwise would make them retry into a conflict with their own booking. That's at-most-once
delivery and I document it. The production answer is a transactional outbox: write the appointment
and an outbox message in one transaction and let a relay deliver at-least-once with idempotent
consumers."
