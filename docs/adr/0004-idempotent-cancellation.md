# ADR-0004: Idempotent cancellation via an atomic conditional update

- **Status:** Accepted. The cancellation notice on the first cancel (D2) was adopted as the default on 2026-12-05 for the
  autonomous build and is implemented and tested in both stacks (exactly one notice, none on a repeat); the author may revert it.
- **Date:** 2026-12-05

## Context

BR5: only `scheduled` appointments can be cancelled; repeated cancellation is idempotent success
"without additional notifications"; `completed` cannot be cancelled.

A naive implementation loads the row, calls `appointment.cancel()`, saves, notifies. Two concurrent
cancel requests both load `scheduled`, both save, both notify: the idempotency property breaks
under exactly the conditions where it matters (client retries, double clicks).

## Decision

- The domain entity owns the transition table:

  | From | `cancel()` result |
  |---|---|
  | `scheduled` | becomes `cancelled` |
  | `cancelled` | unchanged, reported as already cancelled (idempotent) |
  | `completed` | `InvalidStateTransitionError` |

- Storage applies the transition **atomically** as a compare-and-set:

  ```sql
  UPDATE appointments SET status = 'cancelled'
  WHERE id = $1 AND tenant_id = $2 AND status = 'scheduled'
  RETURNING ...;
  ```

  One row updated → this request performed the transition. Zero rows → read the row (tenant-scoped)
  to decide between `not_found` (404), `already_cancelled` (200, no notice) and `completed` (409).
- **[Proposed]** The request that performs the transition requests exactly one cancellation notice
  (best-effort, like confirmation). Repeats request none.
- HTTP: `200` with the appointment in both the "cancelled now" and "already cancelled" cases. The
  client cannot tell them apart, which is the point of idempotency.

## Alternatives considered

| Option | Verdict |
|---|---|
| Load → mutate → save | Lost-update race; duplicate notifications. |
| `SELECT ... FOR UPDATE` then update | Correct, but two round trips and an explicit transaction for what one statement does. |
| Optimistic locking with a `version` column | General-purpose and good for multi-field edits; unnecessary when the status itself is the version. |
| Return `409` on repeated cancel | Violates the spec's idempotency rule and punishes safe client retries. |

## Consequences

- The domain rule is unit-tested on the entity; the atomicity is integration-tested (N concurrent
  cancels → one notice).
- The `UPDATE ... WHERE status = 'scheduled'` duplicates the domain rule in SQL. This is a
  deliberate, documented duplication: the domain explains the rule, the database applies it
  atomically, and the contract tests keep them consistent.

## Interview answer (30 s)

"Cancellation is a compare-and-set: `UPDATE ... WHERE status = 'scheduled'`. If a row came back,
this request did the transition and sends the one notice; if not, I read the row to return 404,
idempotent 200, or 409 for completed. That makes repeated and concurrent cancels safe without an
explicit lock or a version column, because the status itself acts as the version."
