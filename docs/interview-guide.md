# Interview Guide

> How to use: read the **short answer** until you can say it without notes (≈30 s). Then read the
> **follow-ups**, which are where interviewers dig. Every answer links to the decision that backs it;
> if you cannot point to the test that proves a claim, do not make the claim.

---

## Part A: The six questions from the spec (§13)

### A1. Why a fake for unit tests and a real PostgreSQL container for integration tests?

**Short answer.** Different behaviors live in different places. Business rules (future timestamps,
transitions, notify-after-persist) are my code, so I test them in milliseconds with a fake
repository, a fixed clock and a recording notifier. Uniqueness under concurrency, the partial
index, SQLSTATE 23505 and `TIMESTAMPTZ` round-trips are PostgreSQL's behavior; a fake can only
*imitate* them, so I test them against a real, throwaway PostgreSQL via Testcontainers. To keep the
fake honest, the same repository contract tests run against both.

**Follow-ups.**
- *"Why not SQLite or pg-mem?"* Different dialect, different locking; passing tests would prove
  nothing about production. ([ADR-0006](adr/0006-real-postgres-in-integration-fakes-in-unit.md))
- *"Isn't Docker in tests slow?"* Seconds per file: one container per file, truncate between tests.
  The TDD inner loop runs on unit tests, which need no Docker.
- *"Fake vs mock?"* A fake has working logic (stores and finds); a mock records interactions. I
  assert on state with the fake, and on interactions only where the interaction is the behavior
  (the notification).

### A2. Why is a database constraint necessary even after an availability check?

**Short answer.** Check-then-insert is a time-of-check-to-time-of-use race: two requests both check,
both see the slot free, both insert. Application code can't close that gap across connections or
instances. The partial unique index on `(tenant_id, doctor_id, scheduled_at) WHERE status =
'scheduled'` is enforced inside PostgreSQL for every writer, so I don't pre-check at all; I insert
and map that specific violation to 409.

**Follow-ups.**
- *"What actually happens inside PostgreSQL?"* The second inserter finds a conflicting index entry
  from a transaction still in progress, so it waits for that transaction; on commit it raises
  23505, on rollback it proceeds.
- *"Why not `SELECT ... FOR UPDATE`?"* There's no row to lock yet.
- *"Why not SERIALIZABLE?"* Works, but turns conflicts into 40001 errors that need retry loops;
  heavier than a constraint for this problem.
- *"How did you prove it?"* A test that holds transaction A open after inserting, polls
  `pg_stat_activity` until B is waiting on a lock, commits A, and asserts B got the violation;
  plus the rollback variant where B wins. ([testing-strategy.md §6](testing-strategy.md))

### A3. How are test data and tenant boundaries isolated?

**Short answer.** Two separate isolations. *Test data*: each integration test file gets its own
PostgreSQL container on a random port with the real migrations, tables are truncated between
tests, fixtures are created per test with random UUIDs, and nothing can reach a developer database.
*Tenant boundaries*: the tenant comes from a trusted auth adapter, every repository method requires
a tenant ID so a tenant-less query can't be written, and every test that checks a happy path has a
twin where a second tenant tries the same thing and gets the same 404 as for a random ID.

**Follow-ups.**
- *"How do you know the tests would catch a missing filter?"* Mutation check: I removed
  `tenant_id = $2` from the lookup, saw the cross-tenant tests fail, restored it. Recorded in the
  TDD log.
- *"How would you harden it further?"* PostgreSQL Row-Level Security as defense in depth, with the
  tenant set per transaction via `SET LOCAL`. ([ADR-0003](adr/0003-tenant-context-and-isolation.md))
- *"Why 404 and not 403?"* 403 confirms the resource exists: an enumeration oracle.

### A4. What happens when confirmation fails after the database commits?

**Short answer.** The appointment exists, so the API still returns 201; the failure is logged with
the appointment and tenant IDs. Returning an error would be a lie and would make the client retry
into a 409 against its own booking. The guarantee is at-most-once, best-effort, and it's documented.
The production fix is a transactional outbox: write the appointment and a message in the same
transaction, and let a relay deliver at-least-once with idempotent consumers.

**Follow-ups.**
- *"Why not send first, then insert?"* If the insert fails, you've confirmed an appointment that
  doesn't exist.
- *"Why not roll back if the email fails?"* A timeout doesn't mean the email wasn't sent; you can't
  un-send it.
- *"What's at-least-once's downside?"* Duplicates; consumers dedupe on appointment ID.
  ([ADR-0005](adr/0005-best-effort-notification-after-commit.md))

### A5. Why don't coverage and the Go race detector prove database consistency?

**Short answer.** Coverage says which lines ran, not whether anything was checked; a test with no
assertions can reach 100%. The race detector finds unsynchronized access to shared memory between
goroutines in one process. Double booking is a race between database transactions, potentially in
different processes on different machines; the race detector can't see it. Consistency is proven by
the constraint and by tests that force the dangerous interleaving against real PostgreSQL.

**Follow-ups.**
- *"So why run `-race` at all?"* It still catches real bugs in our own Go code: shared state in
  handlers, test helpers, the recording notifier.
- *"What would give you more confidence than coverage?"* Mutation testing: break the code on
  purpose and check a test fails. ([testing-strategy.md §8–9](testing-strategy.md))

### A6. How would the architecture evolve for variable-duration appointments and reliable notifications?

**Short answer.** *Variable duration*: replace the instant with a range and the unique index with
an exclusion constraint:
`EXCLUDE USING gist (tenant_id WITH =, doctor_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status = 'scheduled')`,
which needs the `btree_gist` extension. The half-open range `[)` lets back-to-back appointments
touch without overlapping. The error becomes SQLSTATE 23P01 instead of 23505. *Reliable
notifications*: transactional outbox plus a relay worker using `FOR UPDATE SKIP LOCKED`, retries
with backoff, and idempotent consumers. The service and ports barely change; that's what the ports
were for.

---

## Part B: Questions you should also expect

### B1. "Walk me through a POST /appointments."
Auth adapter resolves tenant (401) → parse and validate body (400) → service asks the clock for
`now`, the domain builds a `scheduled` appointment and rejects past or misaligned times (400) →
repository inserts; the specific unique violation becomes `SlotUnavailable` (409) → after a
successful insert, the notifier is called and its failure is logged, not propagated → 201 with the
envelope. ([architecture.md §4.1](architecture.md))

### B2. "Why ports and adapters for something this small?"
Not for purity: for testability. Three ports (repository, notifier, clock) are exactly the three
things that make tests slow, flaky or non-deterministic. I didn't add ports I didn't need (no ID
generator, no unit of work) and I'd add them when a test or a feature demands it.

### B3. "How is idempotent cancel safe under concurrency?"
Compare-and-set: `UPDATE ... WHERE id AND tenant_id AND status = 'scheduled' RETURNING`. Only the
request that changed a row sends the notice. ([ADR-0004](adr/0004-idempotent-cancellation.md))

### B4. "What did you learn by building it twice?"
Implicit decisions became visible: timestamp precision (ms / µs / ns), RFC 3339 formatting (Go
drops milliseconds by default), unknown JSON fields (Go ignores them by default), 404 vs 405 for
wrong methods. Each one became a line in the contract and a conformance test.

### B5. "How does a `TIMESTAMPTZ` store time zones?"
It doesn't store a zone; it stores an absolute instant (UTC internally) and converts on input and
output using the session time zone. That's why the API normalizes to UTC and formats explicitly.

### B6. "What's the index doing for reads?"
The partial unique index `(tenant_id, doctor_id, scheduled_at) WHERE status = 'scheduled'` matches
the schedule query's predicate and sort order exactly, so the same index enforces the invariant and
serves the read path. ([architecture.md §5](architecture.md))

### B7. "What would you change before production?"
Real identity (OIDC/JWT) instead of test tokens, RLS, outbox, membership validation via
`doctors`/`patients` tables with composite foreign keys `(tenant_id, id)`, pagination on the
schedule, request timeouts on the notifier, structured logging with request IDs, rate limiting,
and a security review for health-data regulation (HIPAA/LGPD).

### B8. "What was your TDD process, concretely?"
One behavior per cycle: write the test, run it, watch it fail **for the right reason**, write the
minimum code, run everything, refactor with tests green. The log in [tdd-log.md](tdd-log.md)
contains the actual commands and outputs, never reconstructed ones.

### B9. "How did you measure performance?"
k6 against both servers on the same machine: a distinct-slot workload for successful-booking
throughput, and a conflict-heavy workload where most requests are expected 409s. Reported
p50/p95/p99, request rate, expected conflicts vs unexpected errors, with the hardware and config.
No targets invented before measuring. (Filled in at M8.)

---

## Part C: Honest limitations (say them before they're found)

1. Tenant isolation is application-enforced (no RLS yet); confidence comes from negative and
   mutation tests.
2. Doctor/patient membership in the tenant is not validated.
3. Notifications are at-most-once.
4. The schedule list has no pagination.
5. Authentication is a test adapter, not a real identity provider.
