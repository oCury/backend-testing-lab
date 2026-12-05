# TDD Log

> Real evidence only. Every entry is copied from a command that was actually executed.
> No reconstructed, summarized-as-if-run, or fabricated output (spec §10).

## Entry template

```markdown
### <Req ID> – <behavior in one sentence>

- **Expected behavior:** ...
- **RED**
  - Command: `...`
  - Observed failure (excerpt): `...`
  - Why this is the *right* failure: ...
- **GREEN**
  - Minimum implementation: ...
  - Command + result: `...` → N passed
- **REFACTOR**
  - Change: ... (or: "none, because ...")
  - Command + result: ...
- **Trade-offs / open questions:** ...
```

**Erratum (review, 2026-12-05):** many M5 and M6 entries give a RED/GREEN result without the exact command, so
their counts cannot be tied to a scope (e.g. M5 counts go 3 → 10 → 4 between entries because each was a different
file or filter, and the ADR-0003 entry's GREEN `8 passed` includes one test its RED list does not name). The
commands were not recorded at the time and are **not** reconstructed here. Entries from "Review fixes" on always
give the command.

A RED is only valid if the test fails **for the reason it is meant to detect** (assertion failure
on the behavior), not because of a typo, missing import, or compile error. A compile error is a
"pre-RED"; fix the scaffolding, then observe the real RED.

## Mutation checks

| Date | Mutation | Test(s) that failed | Restored |
|---|---|---|---|
| 2026-12-05 | Node domain: swap the future check and the slot-grid check in `Appointment.schedule` | `validation order: a past and misaligned scheduled_at reports the future rule first` (`Tests  1 failed \| 11 passed (12)`) | Yes, `Tests  12 passed (12)` |
| 2026-12-05 | Node domain: `scheduledAt <= now` → `scheduledAt < now` | `BR2: rejects a scheduled_at equal to the clock's now` (`Tests  1 failed \| 11 passed (12)`) | Yes, `Tests  12 passed (12)` |
| 2026-12-05 | Node service: call `requestConfirmation` **before** `repository.create` | `requests exactly one confirmation, and only after the appointment is persisted` + `BR8: requests no confirmation when the repository rejects the insert` (`Tests  2 failed \| 2 passed (4)`) | Yes, `Tests  4 passed (4)` |
| 2026-12-05 | Node in-memory fake: `findById` ignores `tenantId` (`row ?? null`) | contract `returns null for another tenant's appointment` + service `BR7: throws AppointmentNotFoundError for another tenant's appointment` (`Tests  2 failed \| 46 passed (48)`) | Yes, `Tests  48 passed (48)` |
| 2026-12-05 | Node migration: down section `DROP TABLE appointments;` → `SELECT 1;` | `rolls back with the down migration and re-applies cleanly with migrate` (`relation "appointments" already exists (42P07)`, `Tests  1 failed \| 5 passed (6)`) | Yes, `Tests  6 passed (6)` |
| 2026-12-05 | Node PG adapter: remove `ORDER BY scheduled_at ASC` from the doctor schedule | **Survived** the contract (`Tests  2 passed \| 14 skipped (16)`); killed by the new `orders the doctor schedule by ORDER BY, not by whatever plan the database picks` (`Tests  1 failed \| 20 passed (21)`) | Yes, `Tests  21 passed (21)` |
| 2026-12-05 | Node row mapper: drop the unknown-status guard, cast `row.status` | `rejects a status the domain does not know instead of casting it` (`Tests  1 failed \| 1 passed (2)`) | Yes, `Tests  2 passed (2)` |
| 2026-12-05 | Node PG adapter: `findById` without `tenant_id = $2` (→ `$2::uuid IS NOT NULL`) | contract `returns null for another tenant's appointment` + contract `reports "not_found" for another tenant's appointment and leaves it scheduled` + `tenant B reading tenant A's id gets null, and A's row is unchanged` + `tenant B cancelling tenant A's id gets not_found, …` + `through the service, tenant B gets AppointmentNotFoundError for get and cancel, …` (`Tests  5 failed \| 81 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Node PG adapter: cancel `UPDATE` without `tenant_id = $2` | `tenant B cancelling tenant A's id gets not_found, and A's row stays scheduled and unchanged` + `through the service, tenant B gets AppointmentNotFoundError …` + contract `reports "not_found" for another tenant's appointment …` (`Tests  3 failed \| 83 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Node domain: future check `<=` → `<` (i.e. `>` → `>=` on "must be later") | `BR2: rejects a scheduled_at equal to the clock's now (strictly later is required)` + `BR2: judges "future" by the injected clock, …` (`Tests  2 failed \| 84 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Migration: drop the `unique_active_appointment` index | contract (PG) `rejects a second active appointment … with SlotUnavailableError` + `maps 23505 on unique_active_appointment …` + schema `creates unique_active_appointment as a partial unique index …` + schema `raises 23505 on constraint unique_active_appointment …` + `10 concurrent creates for one slot …` + barrier `A commits: …` + barrier `A rolls back: …` (`did not block on a lock within 5000 ms`; `Tests  7 failed \| 79 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Migration: index without `WHERE status = 'scheduled'` | contract (PG) `releases the slot: the same slot can be booked again with a new id, and both rows remain` + contract (PG) `never counts a cancelled row as occupying a slot, …` + schema `creates unique_active_appointment as a partial unique index …` (`Tests  3 failed \| 83 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Node PG adapter: map **every** `23505` to `SlotUnavailableError` (constraint check removed) | contract (PG) `rejects a duplicate id in a free slot with an error that is NOT SlotUnavailableError` + `lets a duplicate PRIMARY KEY (23505 on appointments_pkey) propagate unchanged, …` (`Tests  2 failed \| 84 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Node service: `requestConfirmation` before `repository.create` (re-run with the real repository) | `requests exactly one confirmation, and only after the appointment is persisted (checked inside the mock)` + `BR8: requests no confirmation when the repository rejects the insert, …` + integration `10 concurrent creates for one slot: … one confirmation` (10 confirmations; `Tests  3 failed \| 83 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Node PG adapter: cancel `UPDATE` without `AND status = 'scheduled'` (no compare-and-set) | contract (PG) `reports "already_cancelled" on a repeated cancel` + contract (PG) `reports "not_cancellable" for a completed appointment …` + barrier `A cancels and commits: … already_cancelled` + `10 concurrent cancels of one appointment: … exactly one cancellation notice` (`Tests  4 failed \| 82 passed (86)`) | Yes, `Tests  86 passed (86)` |
| 2026-12-05 | Node HTTP: UUID schema without `.toLowerCase()` | `accepts upper-case UUIDs and answers in the lower-case canonical form` (`Tests  1 failed \| 4 passed \| 5 skipped (10)`) | Yes, `cmp` identical |
| 2026-12-05 | Node HTTP: RFC 3339 parser ignores the offset (`- 0 * offsetMinutes`) | `normalizes a scheduled_at with offset +02:00 …` + `… -05:00 with milliseconds …` (`Tests  2 failed \| 3 passed \| 5 skipped (10)`) | Yes, `cmp` identical |
| 2026-12-05 | Node HTTP: fraction digits `padEnd` → `padStart` (".5" read as 5 ms) | **Survived** the HTTP normalization tests (`Tests  5 passed \| 5 skipped (10)`: 5 ms is also off the grid); killed by the new `parseRfc3339` unit tests (`Tests  2 failed \| 9 passed (11)`) | Yes, `cmp` identical |
| 2026-12-05 | Node HTTP: `registerBodyParser(app)` removed (Fastify's default parsers) | `POST /appointments/:id/cancel ignores its request body` with an empty JSON body and with invalid JSON (`expected 400 to be 200`, `Tests  2 failed \| 3 passed \| 11 skipped (16)`) | Yes, `cmp` identical |
| 2026-12-05 | Node JsonLogger: `JSON.stringify` without the try/catch fallback | `never throws: an unserializable context (a cycle) …` (`TypeError: Converting circular structure to JSON`, `Tests  1 failed \| 2 passed (3)`) | Yes, `cmp` identical |
| 2026-12-05 | Node composition root: `SystemClock` always (FIXED_NOW ignored) | E2E `scheduled_at equal to FIXED_NOW → 400 SCHEDULED_AT_NOT_IN_FUTURE` (`expected 201 to be 400`, `Tests  1 failed \| 16 passed (17)`) | Yes, `cmp` identical |
| 2026-12-05 | Node PG adapter: `findById` without `tenant_id = $2` (E2E run) | E2E `BR7: B's GET and cancel of A's id are byte-identical …` (`expected [ 200, 404, 500, 404 ] to deeply equal [ 404, 404, 404, 404 ]`) | Yes, `cmp` identical |
| 2026-12-05 | Node PG adapter: cancel `UPDATE` without `tenant_id = $2` (E2E run) | same E2E test (`expected [ 404, 404, 200, 404 ] …`: B cancelled A's appointment) | Yes, `cmp` identical |
| 2026-12-05 | Migration: `CREATE UNIQUE INDEX` → `CREATE INDEX` (E2E run) | E2E `10 concurrent POSTs → exactly one 201 …` (`expected [ …(10) ] to have a length of 1 but got 10`) + E2E `409 SLOT_UNAVAILABLE when the slot is taken …` (`Tests  2 failed \| 16 passed (18)`) | Yes, `cmp` identical |
| 2026-12-05 | Node pool: no `'error'` listener on the `pg.Pool` | E2E `answers 500 INTERNAL_ERROR … and keeps serving`: vitest reports `Unhandled Errors` · `error: terminating connection due to administrator command` (57P01), the event that kills a real process | Yes, `cmp` identical |
| 2026-12-05 | Go domain: grid check moved before the future check in `domain.Schedule` | `TestSchedule_ReportsTheFutureRuleFirstForAPastAndMisalignedInstant` (`Schedule() error = scheduled_at is not aligned to the slot grid, want ErrScheduledAtNotInFuture`) | Yes, `ok …/internal/domain` |
| 2026-12-05 | Go service: `RequestConfirmation` before `Repository.Create` | `TestCreate_RequestsExactlyOneConfirmationOnlyAfterTheAppointmentIsPersisted` (`the confirmation was requested before the appointment was persisted`) + `TestCreate_BR8_RequestsNoConfirmationWhenTheRepositoryRejectsTheInsert` | Yes, `ok …/internal/application` |
| 2026-12-05 | Go PG adapter: `findByIDSQL` without `tenant_id = $2` (→ `$2::uuid IS NOT NULL`) | contract (PG) `reports not found for another tenant's appointment` + contract (PG) `reports CancelOutcomeNotFound for another tenant's appointment …` (`is scheduled but the cancel update matched no row`) + `TestTenantIsolation_RepositoryRefusesCrossTenantAccess` + `TestTenantIsolation_ServiceAnswersCrossTenantAccessLikeAnUnknownID` | Yes, `cmp` identical |
| 2026-12-05 | Go PG adapter: cancel `UPDATE` without `tenant_id = $2` | contract (PG) `reports CancelOutcomeNotFound for another tenant's appointment …` (`{Kind:1 …}`) + both tenant-isolation tests (`tenant A's row changed`, `cancellation notices = 1, want 0`) | Yes, `cmp` identical |
| 2026-12-05 | Go domain: `!input.ScheduledAt.After(now)` → `input.ScheduledAt.Before(now)` (`>` becomes `>=`) | `TestSchedule_RejectsAScheduledAtThatIsNotStrictlyLaterThanNow/equal_to_now_(strictly_later_is_required)` + `TestCreate_RejectsDomainRuleViolationsBeforePersisting/equal_to_the_clock's_now` | Yes, `cmp` identical |
| 2026-12-05 | Go PG adapter: every `23505` → `ErrSlotUnavailable` (`ConstraintName` check removed) | unit `TestIsActiveSlotConflict/23505_on_the_primary_key` (no Docker) + `TestRepository_LetsADuplicatePrimaryKeyPropagateAsAPgError` + contract (PG) `rejects a duplicate id in a free slot with an error that is NOT ErrSlotUnavailable` | Yes, `cmp` identical |
| 2026-12-05 | Go PG adapter: cancel `UPDATE` without `AND status = 'scheduled'` (no compare-and-set) | `TestConcurrency_ConcurrentCancelsRequestExactlyOneNotice` (`cancellation notices = 10, want exactly 1`) + `TestConcurrency_BarrierCoordinatedCancels` + contract (PG) `… AlreadyCancelled on a repeated cancel` + `… NotCancellable for a completed appointment …` (`status "cancelled", want status "completed"`) | Yes, `cmp` identical |
| 2026-12-05 | Go PG adapter: `ORDER BY scheduled_at ASC` removed | `TestRepository_OrdersTheScheduleByOrderByNotByThePlan` only; the contract's ordering test **survives** (the partial index returns sorted rows), as on Node | Yes, `cmp` identical |
| 2026-12-05 | Go in-memory fake: `FindByID` ignores the tenant | contract (fake) `reports not found for another tenant's appointment` + `… CancelOutcomeNotFound for another tenant's appointment …` + service `TestGetByID/another_tenant's_id` + `TestCancel_OutcomesWithoutATransitionRequestNoNotice/another_tenant's_id_…` | Yes, `cmp` identical |
| 2026-12-05 | Migration: `CREATE UNIQUE INDEX` → `CREATE INDEX` (Go run) | `TestConcurrency_NaiveConcurrentCreatesForOneSlotBookItOnce` (`10 succeeded, 0 ErrSlotUnavailable`) + both `TestConcurrency_BarrierCoordinatedCreates` variants (`backend 92 did not block on a lock within 5s`: fails at the deadline, never hangs) + contract (PG) duplicate slot + `TestMigrations_CreateUniqueActiveAppointmentAsAPartialUniqueIndex` | Yes, `cmp` identical (`git status db/` clean) |
| 2026-12-05 | Go PG adapter: `FindByID` treats every error as "not found" | `TestRepository_ReportsDatabaseFailuresAsErrorsNotAsDomainAnswers` (`FindByID = (found false, err <nil>), want an error`) | Yes, `cmp` identical |
| 2026-12-05 | Go domain: `InvalidStateTransitionError.Error()` returns a fixed text | `TestAppointment_CancelRefusesACompletedAppointment` (`Error() = "invalid state transition", want it to name both statuses`) | Yes, `ok …/internal/domain` |
| 2026-12-05 | Go dependency rule: `internal/domain/slot_grid.go` imports `net/http` | `golangci-lint run ./...` → `import 'net/http' is not allowed from list 'domain': the domain knows nothing about HTTP (depguard)` | Yes, `0 issues.` |
| 2026-12-05 | Go HTTP: `parseUUID` without `strings.ToLower` (→ `strings.Clone`) | `TestPathIDs_AcceptsUpperCaseUUIDs` (`status = 404 …`) + `TestCreate_NormalizesOffsetsAndUpperCaseUUIDs` ×3 (`DoctorID:ABCDEF01-…`) + `TestLoadConfig_ReadsACompleteTestModeEnvironment` (upper-case tenant kept) | Yes, `cmp` identical |
| 2026-12-05 | Go HTTP: fraction padded on the left (`.5` read as 5 ms) | **Survived** `TestCreate_ReadsAFractionAsADecimalFraction` (5 ms is also off the grid, as in Node); killed by `TestParseRFC3339_ReadsFractionsAsDecimalFractionsAndAppliesTheOffset` (`= 2030-01-15 14:00:00.005 +0000 UTC, true; want … 14:00:00.5`) | Yes, `cmp` identical |
| 2026-12-05 | Go HTTP: `json.Valid` check disabled (`if false && …`) | `TestCreate_RejectsBodiesThatAreNotJSONAsMalformed` (invalid JSON, two JSON documents, whitespace only: `error = {Code:VALIDATION_FAILED …}, want code MALFORMED_REQUEST`) | Yes, `cmp` identical |
| 2026-12-05 | Go HTTP: Bearer scheme case-sensitive (`^Bearer `) | `TestAuthentication_AcceptsTheBearerSchemeInAnyCase/bearer` + `/BEARER` (`status = 401, want 201`) | Yes, `cmp` identical |
| 2026-12-05 | Go HTTP: extra body fields allowed (`len(object) < 3`) | `TestCreate_RejectsBodiesThatBreakTheSchemaAsValidationFailed/an_unknown_field` + `/tenant_id_in_the_body` (`status = 201, want 400`) | Yes, `cmp` identical |
| 2026-12-05 | Go HTTP: `recoverPanics` not installed | `TestUnexpectedErrors_APanicIs500AndIsLogged` (`panic: index out of range [3] with length 3 [recovered, repanicked]`, package `FAIL`) | Yes, `cmp` identical |
| 2026-12-05 | Go HTTP: `BodyLimitBytes = 1<<20 - 1` | `TestCreate_AcceptsJSONMediaTypeVariantsAndABodyOfExactly1MiB/exactly_1_MiB` (`status = 400, want 201`) | Yes, `cmp` identical |
| 2026-12-05 | Go composition root: system clock always (FIXED_NOW ignored) | E2E `TestE2E_ErrorCatalogue/scheduled_at_equal_to_FIXED_NOW` (`response = 201 …`) + `conformance:go` 3 failed (`Tests  3 failed \| 104 passed (107)`) | Yes, `cmp` identical |
| 2026-12-05 | Go DTO: timestamp layout without `.000` | `TestCreate_Returns201…` + `TestGetByID_…` (unit) + `conformance:go` 8 failed (`Tests  8 failed \| 99 passed (107)`) | Yes, `cmp` identical |
| 2026-12-05 | Go notifier: message `"… requested"` (without the email stand-in text) | `TestLoggingNotifier_LogsOneLinePerRequestWithTheAppointmentsIDs` ×2 + `conformance:go` 6 failed (every notification assertion times out: `Tests  6 failed \| 101 passed (107)`) | Yes, `cmp` identical |
| 2026-12-05 | Go service: a cancellation notice also for `CancelOutcomeAlreadyCancelled` | `conformance:go`: `cancel … again → 200 cancelled, no second notice (idempotent)` + `10 concurrent cancels … exactly one cancellation notice` (`Tests  2 failed \| 105 passed (107)`) | Yes, `cmp` identical |
| 2026-12-05 | Go HTTP: path id not validated (`r.PathValue("id"), true`) | `conformance:go` 5 failed: malformed path ids → `expected { status: 500, … } to deeply equal { status: 400, … }` (PostgreSQL 22P02 surfaces as 500) + the database-failure test | Yes, `cmp` identical |
| 2026-12-05 | Node HTTP: `BEARER_PATTERN` without the `i` flag | `conformance:node`: `accepts the Bearer scheme in lower case → 201` (`Tests  1 failed \| 106 passed (107)`) | Yes, `cmp` identical |
| 2026-12-05 | Go dependency rule: `internal/httpapi/dto.go` imports `github.com/jackc/pgx/v5` | `golangci-lint run ./...` → `import 'github.com/jackc/pgx/v5' is not allowed from list 'httpapi': … (depguard)` | Yes, `0 issues.` |
| 2026-12-05 | CI workflow: `${{ matrix.target }}` → `${{ matrix.targt }}` in the conformance step | `actionlint` exit 1: `property "targt" is not defined in object type {target: string} [expression]` | Yes, `cmp` identical, `actionlint` exit 0 |
| 2026-12-05 | CI workflow: `run: go mod download` → `run: cd $GITHUB_WORKSPACE/go && ls *.mod` | `actionlint` exit 1 (shellcheck): `SC2035 … Use ./*glob* or -- *glob*` + `SC2086 … Double quote to prevent globbing and word splitting` | Yes, `cmp` identical, `actionlint` exit 0 |
| 2026-12-05 | perf helper: `conflictTarget` ignores the phase (`distinctSlot('measured', …)`) | `conflictTarget: warm-up and measured runs contend for different slots` (`ℹ pass 15 · ℹ fail 1`) | Yes, `cmp` identical, `ℹ pass 16` |
| 2026-12-05 | perf helper: `classifyCreate` treats **any** 409 as an expected conflict (error code not checked) | `classifyCreate: only 201 counts as a booking; 409 SLOT_UNAVAILABLE is expected only where conflicts are` (`ℹ fail 1`) | Yes, `cmp` identical, `ℹ pass 16` |
| 2026-12-05 | k6 distinct-slots: `distinctSlot(PHASE, index % 50)` (slots repeat) | k6 warm-up: `✗ 'count==0' count=1337`, `bookings_created 50`, console `unexpected create response: status=409 … SLOT_UNAVAILABLE`; `perf/run.sh` → `ERROR: node × distinct-slots warm-up: k6 exited 99`, exit 1 | Yes, `cmp` identical |
| 2026-12-05 | k6 conflict-heavy: in the measured phase the winner cancels with the **other** tenant's token | k6 measured: `✗ 'count==0' count=4`, `✗ cancel: 200 ↳ 0% — ✓ 0 / ✗ 4`, console `unexpected cancel response: status=404 … APPOINTMENT_NOT_FOUND`; `perf/run.sh` → `ERROR: node × conflict-heavy: k6 exited 99` | Yes, `cmp` identical |
| 2026-12-05 | Node `reusingPoolQueries`: always `client.release()` (keeps a client even after FATAL) | `a FATAL error (the backend was terminated) still discards the client, and the pool recovers` (`Error: Connection terminated unexpectedly`, `Tests  1 failed \| 1 passed (2)`) | Yes, `cmp` identical |
| 2026-12-05 | Node `reusingPoolQueries`: keep the client on any `DatabaseError` (severity not checked) | same test (`Error: Connection terminated unexpectedly`, `Tests  1 failed \| 1 passed (2)`) | Yes, `cmp` identical |
| 2026-12-05 | Node HTTP (review fixes): `appointment-routes.ts` from `HEAD` (cancel under the 1 MiB JSON parser) | `TARGET=node npx vitest run tests/cancel-and-notifications.test.ts` (conformance): `× cancel ignores its body (plain text over 1 MiB) → 200 cancelled`, same for JSON, `AssertionError: expected { status: 400, …(1) } to deeply equal { status: 200, …(1) }` (`Tests  2 failed \| 9 passed (11)`) | Yes (fixed file copied back) |
| 2026-12-05 | Node HTTP (review fixes): `BEARER_PATTERN` without the `i` flag | `npx vitest run --project unit tests/unit/http/authentication.test.ts`: `× accepts the scheme spelled "bearer" …` (and `"BEARER"`, `"BeArEr"`), `AssertionError: expected 401 to be 201` | Yes, `Tests  14 passed (14)` |
| 2026-12-05 | Go process (review fixes): `httpServer.Shutdown(shutdownCtx)` → `httpServer.Close()` | `TARGET=go npx vitest run tests/process.test.ts` (conformance): `× on SIGTERM stops accepting connections but finishes an in-flight request (201), then exits 0` (and SIGINT), `AssertionError: expected '' to match /^HTTP\/1\.1 201 /` (`Tests  2 failed \| 11 passed (13)`) | Yes (file copied back) |
| 2026-12-05 | Node composition root: `new PostgresAppointmentRepository(pool)` (the fix unwired) | E2E `20 sequential 409 SLOT_UNAVAILABLE leave the server's connections in place` (`expected [] to deeply equal [ 299 ]`); k6 conflict-heavy smoke (32 VUs, 4 s): `db_sessions=10154`, 1996.1 RPS (10 sessions with the fix) | Yes, `cmp` identical |

## Entries

### M0 – The unit test project runs without Docker, and typecheck/lint pass on the scaffold

- **Expected behavior:** `npm run test:unit` executes only `tests/unit/**` (Vitest project `unit`), needs
  no Docker, and a trivial test passes; `npm run typecheck` and `npm run lint` exit 0.
- **Evidence** (scaffold check, not a behavior cycle, so there is no RED)
  - Command: `cd node && npm run test:unit`
  - Output (excerpt): `RUN  v5.1.2 …/node` · `Test Files  1 passed (1)` · `Tests  1 passed (1)` · exit 0
  - Command: `npm run typecheck` → `tsc --noEmit`, exit 0. `npm run lint` → `eslint .`, exit 0.
  - Command: `npx vitest run --project integration` → `No test files found` (exit 1): expected until
    M3 adds the first integration test; the project is wired but empty.
- **Trade-offs / open questions:** TypeScript is pinned to 6.0.3, not 7.x, because
  `typescript-eslint@8.74.0` declares `typescript >=4.8.4 <6.1.0` as a peer dependency.
  The smoke test is deleted as soon as M1 adds real tests.

---

## M1 – Domain (`node/src/domain`)

All commands below were run from `node/`. `T` = `npx vitest run --project unit tests/unit/domain/appointment.test.ts`.

### BR1 – A valid future appointment is created with status `scheduled`

- **Expected behavior:** `Appointment.schedule(input, now)` with `now = 2030-01-15T13:00Z` and
  `scheduled_at = 14:00Z` returns an appointment with status `scheduled` and the given ids/instant.
- **RED**
  - Command: `T`
  - Pre-RED (scaffolding): `Error: Cannot find module '../../../src/domain/appointment.ts'`. Fixed by
    adding the module with the final signature and a body that throws.
  - Observed failure (excerpt): `× BR1: creates a valid future appointment with status scheduled` ·
    `Error: not implemented: 33333333-3333-4333-8333-333333333333 2030-01-15T13:00:00.000Z`
  - Why this is the *right* failure: the module, class and signature exist; the only thing missing is
    the behavior. (For a brand-new method there is no earlier behavior to assert against.)
- **GREEN**
  - Minimum implementation: private constructor storing the props; `schedule` returns
    `new Appointment({ ...input, status: 'scheduled' })`, ignoring `now`.
  - Command + result: `T` → `Tests  1 passed (1)`
- **REFACTOR:** none yet; the entity had a single path.
- **Trade-offs / open questions:** ids are aliases of `string`, not branded types; UUID shape is
  validated at the HTTP boundary (M5).

### BR2 – A `scheduled_at` in the past is rejected

- **Expected behavior:** `now = 14:00Z`, `scheduled_at = 13:45Z` → `ScheduledAtNotInFutureError`.
- **RED**
  - Command: `T` (the error class was added first as scaffolding, with no behavior)
  - Observed failure (excerpt): `× BR2: rejects a scheduled_at in the past` ·
    `AssertionError: expected function to throw an error, but it didn't`
  - Why this is the *right* failure: `schedule` accepted a past instant; assertion on the behavior.
- **GREEN**
  - Minimum implementation: `if (scheduledAt.getTime() < now.getTime()) throw …` (deliberately `<`:
    the minimum for this test).
  - Command + result: `T` → `Tests  2 passed (2)`
- **REFACTOR:** none.
- **Trade-offs / open questions:** the minimal `<` leaves the exact-now case open; the next cycle
  drives it.

### BR2 – `scheduled_at` equal to the clock's `now` is rejected (strictly later)

- **Expected behavior:** `now = 14:00:00.000Z`, `scheduled_at = 14:00:00.000Z` → `ScheduledAtNotInFutureError`.
- **RED**
  - Command: `T`
  - Observed failure (excerpt): `× BR2: rejects a scheduled_at equal to the clock's now (strictly later is required)` ·
    `AssertionError: expected function to throw an error, but it didn't`
  - Why this is the *right* failure: the `<` comparison lets the equal instant through, which is exactly
    the boundary BR2 forbids.
- **GREEN**
  - Minimum implementation: `<` → `<=`.
  - Command + result: `T` → `Tests  3 passed (3)`
- **REFACTOR:** none.
- **Trade-offs / open questions:** comparison is on epoch milliseconds (the contract precision).

### Slot grid (D1 / ADR-0008) – a future `scheduled_at` off the 15-minute grid is rejected

- **Expected behavior:** with `now = 13:00Z`, `14:07:00.000Z`, `14:00:30.000Z` and `14:00:00.001Z` →
  `ScheduledAtNotAlignedError`; `14:15`, `14:30`, `14:45` accepted. `SLOT_MINUTES === 15`.
- **RED**
  - Command: `T` (error class and the `SLOT_MINUTES` constant added first as scaffolding)
  - Observed failure (excerpt): `× slot grid: rejects a future scheduled_at with minutes off the grid` ·
    `× … with non-zero seconds` · `× … with non-zero milliseconds` ·
    `AssertionError: expected function to throw an error, but it didn't` · `Tests  3 failed | 7 passed (10)`
  - Why this is the *right* failure: all three misaligned instants were accepted; the aligned cases and
    the constant check already passed, as expected for scaffolding.
- **GREEN**
  - Minimum implementation: `isAlignedToSlotGrid(instant)` = `instant.getTime() % (15 * 60_000) === 0`,
    checked in `schedule` after the future rule.
  - Command + result: `T` → `Tests  10 passed (10)`
- **REFACTOR:** none; the constant and helper were named from the start (`slot-grid.ts`).
- **Trade-offs / open questions:** epoch-modulo works because the Unix epoch is a slot boundary and JS
  time has no leap seconds. Offsets are irrelevant: the check runs on the absolute instant (UTC).

### BR2 – The first valid future instant (next slot boundary) is accepted; validation order

- **Expected behavior:** `now = 13:59:59.999Z` → `14:00Z` accepted. A past **and** misaligned value
  (`13:07Z` with `now = 14:00Z`) reports `ScheduledAtNotInFutureError` (contract §5: future, then alignment).
- **RED:** **none observed.** Command `T` → `Tests  12 passed (12)` on the first run: both are
  characterization/boundary tests of behavior the previous cycles already produced. To prove they can
  fail, mutation checks were run (see the table above): swapping the two checks fails the order test;
  `<=` → `<` fails the exact-now test.
- **GREEN:** no code change.
- **REFACTOR:** none.
- **Trade-offs / open questions:** written test-after by necessity (the behavior was a consequence of
  earlier minimal code); recorded as such rather than presented as a RED.

### Immutability – changing the input or returned `Date` does not alter the appointment

- **Expected behavior:** mutating the caller's input `Date` and the `Date` returned by `scheduledAt`
  leaves the entity at `14:00Z`; the entity is frozen.
- **RED**
  - Command: `T`
  - Observed failure (excerpt): `AssertionError: expected '2030-01-15T21:00:00.000Z' to be '2030-01-15T14:00:00.000Z'`
  - Why this is the *right* failure: the entity shared the caller's mutable `Date` (aliasing), so an
    outside mutation changed the appointment, which `readonly` alone cannot prevent at runtime.
- **GREEN**
  - Minimum implementation: store epoch ms in a private field `#scheduledAtMs`; `get scheduledAt()`
    returns `new Date(ms)`; `Object.freeze(this)` in the constructor.
  - Command + result: `T` → `Tests  13 passed (13)`
- **REFACTOR:** none.
- **Trade-offs / open questions:** a fresh `Date` per getter call is a tiny allocation; correctness wins.

### BR5 – Cancelling a `scheduled` appointment returns a new `cancelled` appointment

- **Expected behavior:** `cancel()` → `{ transitioned: true, appointment }` with status `cancelled`,
  same id/instant, a new object; the original stays `scheduled`.
- **RED**
  - Command: `T` (method added with its final signature, body throws)
  - Observed failure (excerpt): `Error: not implemented: cancel 33333333-3333-4333-8333-333333333333`
  - Why this is the *right* failure: the method exists; only the transition is missing.
- **GREEN**
  - Minimum implementation: `return { appointment: this.withStatus('cancelled'), transitioned: true }`
    (`withStatus` builds a new instance from `toProps()`).
  - Command + result: `T` → `Tests  14 passed (14)`
- **REFACTOR:** none at this step.

### BR5 – Cancelling an already `cancelled` appointment is idempotent (no transition)

- **Expected behavior:** `cancelled.cancel()` → `{ transitioned: false, appointment: <same object> }`.
- **RED**
  - Command: `T`
  - Observed failure (excerpt): `AssertionError: expected true to be false // Object.is equality`
  - Why this is the *right* failure: the unconditional transition reported a second state change, which
    is what would trigger a second notification at the service level.
- **GREEN**
  - Minimum implementation: `if (status === 'cancelled') return { appointment: this, transitioned: false }`.
  - Command + result: `T` → `Tests  15 passed (15)`
- **REFACTOR:** none at this step.

### Rehydration – `Appointment.restore` loads a stored appointment without the creation rules

- **Expected behavior:** a past, misaligned, `completed` appointment can be restored as-is (storage
  holds history; creation rules apply only to new bookings).
- **RED**
  - Command: `T`
  - Observed failure (excerpt): `Error: not implemented: restore 33333333-3333-4333-8333-333333333333`
  - Why this is the *right* failure: the factory exists with its final signature; no behavior yet.
- **GREEN**
  - Minimum implementation: `return new Appointment(props)`.
  - Command + result: `T` → `Tests  16 passed (16)`
- **REFACTOR:** none.

### BR5 – Cancelling a `completed` appointment is an invalid state transition

- **Expected behavior:** `completed.cancel()` throws `InvalidStateTransitionError`; the appointment is unchanged.
- **RED**
  - Command: `T`
  - Observed failure (excerpt): `× BR5: cancelling a completed appointment is an invalid state transition` ·
    `AssertionError: expected function to throw an error, but it didn't`
  - Why this is the *right* failure: `completed` fell through to the transition path and was cancelled.
- **GREEN**
  - Minimum implementation: `if (status === 'completed') throw new InvalidStateTransitionError(…)`.
  - Command + result: `T` → `Tests  17 passed (17)`
- **REFACTOR**
  - Change: replaced the `if` chain with an exhaustive `switch` over `AppointmentStatus` (the full
    ADR-0004 transition table in one place; a new status becomes a compile error).
  - Command + result: `npx vitest run --project unit` → `Tests  17 passed (17)`; `npm run typecheck`
    and `npm run lint` exit 0.
- **Trade-offs / open questions:** the same rule is applied atomically in SQL at M3
  (`WHERE status = 'scheduled'`); the contract suite keeps both consistent.

---

## M2 – Application service, ports, test doubles and the repository contract suite

All commands run from `node/`. `C` = `npx vitest run --project unit tests/unit/application/in-memory-appointment-repository.test.ts`
(the contract suite run against the fake); `S` = `npx vitest run --project unit tests/unit/application/appointment-service.test.ts`.

Test doubles (in `node/tests/support/`): `InMemoryAppointmentRepository` (fake), `FixedClock` (stub),
`RecordingNotifier` (mock, with an `observe` hook that runs **inside** each call), `RecordingLogger`,
and an inline stub repository whose `create` always rejects.

### Contract – `create` / `findById` round trip, unknown id and other tenant return `null`

- **Expected behavior:** a created appointment is found field for field (instant to the ms); an unknown
  id and another tenant's id both return `null`.
- **RED**
  - Command: `C` (fake skeleton: every method rejects with "not implemented")
  - Observed failure (excerpt): `× returns a created appointment by id, field for field, to the millisecond` ·
    `× returns null for an unknown id` · `× returns null for another tenant's appointment` ·
    `Error: not implemented: create …` · `Tests  3 failed (3)`
  - Why this is the *right* failure: the suite and the port compile; the fake has no behavior yet.
- **GREEN**
  - Minimum implementation: a `ReadonlyMap` replaced on every write (`new Map(old).set(...)`);
    `findById` returns the row only when `row.tenantId === tenantId`.
  - Command + result: `C` → `Tests  3 passed (3)`
- **REFACTOR:** none.
- **Trade-offs / open questions:** equality uses a `view()` helper, because `scheduledAt` lives in a
  private field that `toEqual` cannot see; comparing entities directly would pass for different instants.

### Contract – unique active slot; only that rule is a `SlotUnavailableError`

- **Expected behavior:** a second active appointment for (tenant, doctor, slot) → `SlotUnavailableError`;
  same slot for another tenant or another doctor → accepted; a duplicate **id** in a free slot → an
  error that is **not** `SlotUnavailableError` (mirrors "only `unique_active_appointment` maps to 409").
- **RED**
  - Command: `C`
  - Observed failure (excerpt): `× rejects a second active appointment …` ·
    `AssertionError: promise resolved "undefined" instead of rejecting` ·
    `× rejects a duplicate id in a free slot …` · `AssertionError: expected null to be an instance of Error` ·
    `Tests  2 failed | 5 passed (7)`
  - Why this is the *right* failure: the fake accepted duplicates and silently overwrote the row with the
    same id. The two "allowed" cases passed already, as they should.
- **GREEN**
  - Minimum implementation: reject an existing id with a plain `Error`; reject with
    `SlotUnavailableError` when a `scheduled` row has the same tenant, doctor and epoch ms.
  - Command + result: `C` → `Tests  7 passed (7)`
- **REFACTOR:** none.

### Contract – `listScheduledForDoctor` filters by tenant, doctor and status and sorts ascending

- **Expected behavior:** inserted out of order with cancelled, completed, other-doctor and other-tenant
  noise, the list returns exactly `[09:00, 11:30, 16:00]`; an unknown doctor returns `[]`.
- **RED**
  - Command: `C`
  - Observed failure (excerpt): `Error: not implemented: listScheduledForDoctor aaaaaaaa-… 11111111-…` ·
    `Tests  2 failed | 7 passed (9)`
  - Why this is the *right* failure: the method had no behavior; the earlier cases stayed green.
- **GREEN**
  - Minimum implementation: filter on the three predicates, `toSorted` by epoch ms.
  - Command + result: `C` → `Tests  9 passed (9)`
- **REFACTOR:** none.

### Contract – `cancelIfScheduled` outcomes, slot release, cancelled rows never occupy a slot

- **Expected behavior:** `scheduled` → `{kind:'cancelled'}` and the row is `cancelled`; repeat →
  `already_cancelled`; `completed` → `not_cancellable` (unchanged); unknown id and other tenant →
  `{kind:'not_found'}` (tenant A's row byte-identical); after cancel the slot can be booked again with a
  new id and both rows remain; inserting a `cancelled` row next to an active one is accepted.
- **RED**
  - Command: `C`
  - Observed failure (excerpt): six × `Error: not implemented: cancelIfScheduled …`, and the seventh, a
    real assertion: `× never counts a cancelled row as occupying a slot …` ·
    `AssertionError: promise rejected "SlotUnavailableError: the doctor already …" instead of resolving` ·
    `Tests  7 failed | 9 passed (16)`
  - Why this is the *right* failure: the six are a missing method; the seventh exposed a real bug in the
    fake: its slot check ignored the **candidate's** status, so it was stricter than PostgreSQL's partial
    index (`WHERE status = 'scheduled'` applies to the new row too).
- **GREEN**
  - Minimum implementation: tenant-scoped lookup → `not_found`; an exhaustive `switch` on status
    mirroring `UPDATE … WHERE status = 'scheduled'` + the follow-up read (uses the domain's `cancel()`
    for the transition); the slot check returns `false` when the candidate is not `scheduled`.
  - Command + result: `C` → `Tests  16 passed (16)`; `npm run typecheck`, `npx eslint tests src` clean.
- **REFACTOR:** none.
- **Trade-offs / open questions:** the fake is single-threaded, so it cannot prove atomicity; the same
  suite runs against PostgreSQL in M3 and the concurrency proof is M4.

### BR1 – `AppointmentService.create` persists and returns a `scheduled` appointment with a UUID

- **Expected behavior:** with `FixedClock(13:00Z)`, booking `14:00Z` returns status `scheduled`, an id
  matching UUID v4, and the fake contains it.
- **RED**
  - Command: `S` (service skeleton: methods reject with "not implemented")
  - Observed failure (excerpt): `Error: not implemented: create aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa [object Object]`
  - Why this is the *right* failure: ports, doubles and the class compile; no use case yet.
- **GREEN**
  - Minimum implementation: `Appointment.schedule({ ...command, id: randomUUID() }, new Date())`, then
    `repository.create`. Deliberately the **wall clock**: nothing yet demanded the injected one.
  - Command + result: `S` → `Tests  1 passed (1)`
- **REFACTOR:** none.

### BR2 – The service judges "future" by the injected clock and persists nothing on rejection

- **Expected behavior:** `FixedClock(2030-01-15T14:00Z)`, booking `14:00Z` → `ScheduledAtNotInFutureError`,
  repository empty, no notification.
- **RED**
  - Command: `S`
  - Observed failure (excerpt): `AssertionError: promise resolved "Appointment{ …(5) }" instead of rejecting`
  - Why this is the *right* failure: the wall clock (2026) makes a 2030 slot "future", proving the
    service ignored the injected clock.
- **GREEN**
  - Minimum implementation: `new Date()` → `this.#deps.clock.now()`.
  - Command + result: `S` → `Tests  2 passed (2)`
- **REFACTOR:** none.

### Notification ordering – exactly one confirmation, requested only after persistence

- **Expected behavior:** after `create`, the notifier recorded exactly one `confirmation` call, and
  **at the moment of that call** the repository already held the row as `scheduled`.
- **RED**
  - Command: `S`
  - Observed failure (excerpt): `AssertionError: expected [] to deeply equal [ { kind: 'confirmation', …(2) } ]` ·
    `-     "observedAtCallTime": "scheduled",` · `+ []`
  - Why this is the *right* failure: no confirmation was requested at all.
- **GREEN**
  - Minimum implementation: `await notifier.requestConfirmation(appointment)` after `repository.create`.
  - Command + result: `S` → `Tests  3 passed (3)`
- **REFACTOR:** none.
- **Trade-offs / open questions:** the mock's `observe` hook **records** what it saw instead of calling
  `expect` inside the hook: the service swallows notifier errors (BR9), so a failing `expect` thrown inside
  the mock would be caught, logged and hidden. Checking call order after the fact would also pass for
  "notify, then save"; the in-call observation does not (see the mutation table).

### BR8 – No confirmation when the repository rejects the insert; the error propagates

- **Expected behavior:** a stub repository whose `create` rejects with `SlotUnavailableError` → the
  service rejects with that error and the notifier has zero calls.
- **RED:** **none observed.** `S` → `Tests  4 passed (4)` on the first run: the ordering cycle already
  placed the notification after an awaited insert. Proof that the test can fail: mutation
  "notify before `repository.create`" → `× requests exactly one confirmation, and only after the
  appointment is persisted` (`observedAtCallTime` was `absent`) and `× BR8: …` with
  `AssertionError: expected [ { kind: 'confirmation', …(2) } ] to have a length of +0 but got 1` ·
  `Tests  2 failed | 2 passed (4)`; restored → `Tests  4 passed (4)`.
- **GREEN / REFACTOR:** no change.

### BR9 – A failed confirmation still returns the created appointment and is logged with context

- **Expected behavior:** the notifier throws `Error('email provider unavailable')` → `create` resolves
  with the `scheduled` appointment, the row exists, one confirmation was attempted, and the logger has
  exactly one entry whose context includes `appointmentId`, `tenantId` and the error.
- **RED**
  - Command: `S`
  - Observed failure (excerpt): `× BR9: still returns the created appointment when the confirmation fails …` ·
    `Error: email provider unavailable`
  - Why this is the *right* failure: the notifier's error escaped `create`, which is exactly the
    "report not-created for a created appointment" outcome ADR-0005 forbids.
- **GREEN**
  - Minimum implementation: `try { await requestConfirmation } catch (error) { logger.error(msg, { appointmentId, tenantId, error }) }`.
  - Command + result: `S` → `Tests  5 passed (5)`
- **REFACTOR:** deferred to the cancellation-notice cycle, where the duplication appeared (below).
- **Trade-offs / open questions:** the logger is a minimal port (`error(message, context)`), the only
  log call the application layer makes. The HTTP layer will adapt it to Fastify's logger in M5.

### `getById` – returns the caller tenant's appointment in any status

- **RED**
  - Command: `S`
  - Observed failure (excerpt): `Error: not implemented: getById aaaaaaaa-… 5b8865bf-…`
  - Why this is the *right* failure: missing use case.
- **GREEN**
  - Minimum implementation: delegate to `findById`; on `null` throw a plain `Error('not found')`
    (the minimum; the error type is driven by the next test).
  - Command + result: `S` → `Tests  6 passed (6)`
- **REFACTOR:** none.

### BR7 (service) – unknown id and another tenant's id both raise `AppointmentNotFoundError`

- **RED**
  - Command: `S`
  - Observed failure (excerpt): `× BR7: throws AppointmentNotFoundError for an unknown id …` ·
    `× … for another tenant's appointment …` ·
    `AssertionError: expected Error: not found to be an instance of AppointmentNotFoundError`
  - Why this is the *right* failure: the cases were rejected, but not with the domain error the HTTP layer
    maps to `404 APPOINTMENT_NOT_FOUND`.
- **GREEN**
  - Minimum implementation: throw `AppointmentNotFoundError`.
  - Command + result: `S` → `Tests  8 passed (8)`
- **REFACTOR:** none.

### `listScheduledForDoctor` – returns scheduled appointments in chronological order

- **RED**
  - First attempt was a **wrong RED**: the test also called `service.cancel` to create a cancelled row,
    so it failed with `Error: not implemented: cancel …`, a reason unrelated to listing. The test was
    rewritten to seed the cancelled row through the repository.
  - Command: `S`
  - Observed failure (excerpt): `Error: not implemented: listScheduledForDoctor aaaaaaaa-… 11111111-…`
  - Why this is the *right* failure: the listing use case itself was missing.
- **GREEN**
  - Minimum implementation: delegate to `repository.listScheduledForDoctor`.
  - Command + result: `S` → `Tests  9 passed (9)`
- **REFACTOR:** none.

### BR5 (service) – cancelling a `scheduled` appointment requests exactly one cancellation notice, after persistence

- **Expected behavior (D2):** returns `cancelled`; the notifier recorded one `cancellation_notice`, and at
  call time the repository already held the row as `cancelled`.
- **RED**
  - Command: `S`
  - Observed failure (excerpt): `Error: not implemented: cancel aaaaaaaa-… 1760d1ec-…`
  - Why this is the *right* failure: missing use case.
- **GREEN**
  - Minimum implementation: `cancelIfScheduled`; `not_found` → plain `Error`; otherwise request the notice
    and return the appointment (unconditionally, the minimum).
  - Command + result: `S` → `Tests  10 passed (10)`
- **REFACTOR:** none.

### BR5 (service) – a repeated cancel succeeds and requests no second notice

- **RED**
  - Command: `S`
  - Observed failure (excerpt): `AssertionError: expected [ { …(3) }, { …(3) } ] to have a length of 1 but got 2`
  - Why this is the *right* failure: the unconditional notice fired again on `already_cancelled`, the
    exact duplicate-notification bug ADR-0004 is about.
- **GREEN**
  - Minimum implementation: notify only when `outcome.kind === 'cancelled'`.
  - Command + result: `S` → `Tests  11 passed (11)`
- **REFACTOR:** none at this step.

### BR5 (service) – cancelling a `completed` appointment raises `InvalidStateTransitionError`, no notice

- **RED**
  - Command: `S`
  - Observed failure (excerpt): `AssertionError: promise resolved "Appointment{ …(5) }" instead of rejecting`
  - Why this is the *right* failure: `not_cancellable` was treated as success.
- **GREEN**
  - Minimum implementation: `not_cancellable` → `throw new InvalidStateTransitionError(status, 'cancelled')`.
  - Command + result: `S` → `Tests  12 passed (12)`
- **REFACTOR:** none at this step.

### BR7 (service) – cancelling an unknown id or another tenant's appointment raises `AppointmentNotFoundError`

- **Expected behavior:** no notice; tenant A's row stays `scheduled`.
- **RED**
  - Command: `S`
  - Observed failure (excerpt): `AssertionError: expected Error: not found to be an instance of AppointmentNotFoundError` (both cases)
  - Why this is the *right* failure: rejected, but not with the error mapped to 404.
- **GREEN**
  - Minimum implementation: throw `AppointmentNotFoundError`.
  - Command + result: `S` → `Tests  14 passed (14)`
- **REFACTOR:** none at this step.

### Cancellation notice is best-effort – a failure still returns the cancelled appointment and is logged

- **RED**
  - Command: `S`
  - Observed failure (excerpt): `× the cancellation notice is best-effort …` · `Error: email provider unavailable`
  - Why this is the *right* failure: the notifier's error escaped `cancel` although the row was already
    cancelled.
- **GREEN**
  - Minimum implementation: the same `try/catch` + `logger.error` as in `create` (duplicated on purpose).
  - Command + result: `S` → `Tests  15 passed (15)`
- **REFACTOR**
  - Change: extracted `#notifyBestEffort(kind, appointment)` (one try/catch, one log shape with
    `notification`, `appointmentId`, `tenantId`, `error`); replaced the `if` chain in `cancel` with an
    exhaustive `switch` over `CancelOutcome['kind']`.
  - Command + result: `npx vitest run --project unit` → `Test Files  3 passed (3)` · `Tests  48 passed (48)`;
    `npm run typecheck` exit 0; `npm run lint` exit 0.

### M2 gate – coverage of `src/domain` + `src/application`

- Command: `npm run test:coverage` (v8, thresholds 80% on lines/branches/functions/statements)
- Output (excerpt): `Tests  48 passed (48)` · `Statements   : 100% ( 52/52 )` · `Branches     : 100% ( 15/15 )` ·
  `Functions    : 100% ( 20/20 )` · `Lines        : 100% ( 52/52 )` · `2 empty files skipped.` (`ids.ts`,
  `ports.ts`: type-only modules).
- Diagnostic only (testing-strategy §8): coverage says these lines ran, the assertions above say what
  they must do.

---

## M3 – Shared migrations (dbmate), Testcontainers lifecycle, PostgreSQL adapter

All commands run from `node/`. `P` = `npx vitest run --project integration tests/integration/postgres-appointment-repository.test.ts`;
`SCH` = `npx vitest run --project integration tests/integration/schema.test.ts`. Every integration run starts
its own `postgres:16-alpine` container through `@testcontainers/postgresql` on a random host port.

### Infra (D3 / ADR-0007) – dbmate 2.38.2 runs on this Mac and applies `db/migrations` to a Testcontainers PostgreSQL

- **Expected behavior:** the integration helper starts PostgreSQL 16, waits through the module's
  log + port wait strategy (no `sleep`), takes the **dynamic** URI, runs the npm `dbmate` binary
  (`resolveBinary()` → `--url <uri>?sslmode=disable --migrations-dir ../db/migrations --no-dump-schema migrate`),
  truncates before each test, and closes the pool before stopping the container (`try/finally`).
- **Verification of the tool:** `npm install --save-exact -D dbmate@2.38.2` → `npx dbmate --version` →
  `dbmate version 2.38.2`; `node_modules/@dbmate/` contains `darwin-arm64`.
- **RED**
  - Command: `SCH` with an empty `db/migrations/`
  - Observed failure (excerpt): `FAIL … schema applied from db/migrations by dbmate …` ·
    `Error: Command failed: …/node_modules/@dbmate/darwin-arm64/bin/dbmate --url postgres://test:test@localhost:32769/test?sslmode=disable --migrations-dir …/db/migrations --no-dump-schema migrate` ·
    `Error: no migration files found` · `Tests  5 skipped (5)`
  - Why this is the *right* failure: Docker, Testcontainers, the dynamic port (32769) and the dbmate
    binary all worked. The only missing thing was the migration itself.
- **GREEN**
  - Minimum implementation: `npx dbmate --migrations-dir db/migrations new create_appointments` →
    `db/migrations/20261205200623_create_appointments.sql`. The `-- migrate:up` section is exactly
    architecture §5 (table, `CHECK`, partial unique index). The `-- migrate:down` section is `DROP TABLE appointments`.
  - Command + result: `SCH` → `Tests  5 passed (5)`. The 5 tests: host port ≠ 5432 and matches the URI;
    one version in `schema_migrations`; `pg_indexes.indexdef` equals
    `CREATE UNIQUE INDEX unique_active_appointment ON public.appointments USING btree (tenant_id, doctor_id, scheduled_at) WHERE ((status)::text = 'scheduled'::text)`;
    a raw second active insert raises `23505` on `unique_active_appointment`; status `'pending'` raises `23514`.
- **Down migration** (characterization: it passed on the first run, so its RED comes from a mutation)
  - Test: `rolls back with the down migration and re-applies cleanly with migrate` → `SCH` → `Tests  6 passed (6)`.
  - Mutation `DROP TABLE appointments;` → `SELECT 1;`: `× rolls back with the down migration …` ·
    `Error: pq: relation "appointments" already exists (42P07)` · `Tests  1 failed | 5 passed (6)`. Restored.
- **Trade-offs / open questions:** dbmate is a Go binary distributed through npm, so the tests call it
  with `execFile` rather than through a JS API. The package's only export is `resolveBinary()`. The Go library
  check is still pending for M6. `sslmode=disable` is required because dbmate's `pq` driver
  defaults to TLS, which the test container does not offer.

### Contract on PostgreSQL – skeleton adapter: all 16 contract tests fail

- **RED**
  - Command: `P` (adapter whose four methods reject with `not implemented`)
  - Observed failure (excerpt): 16 × (`× returns a created appointment by id …`, `× rejects a second active appointment …`,
    `× releases the slot …`, …) · `Error: not implemented: create 070a4856-…` · `Tests  16 failed (16)`
  - Why this is the *right* failure: the suite, container and migrations work. The adapter has no behavior yet.

### BR3 / BR4 – `create` + `findById` on PostgreSQL; only `unique_active_appointment` maps to `SlotUnavailableError`

- **Expected behavior:** round trip field for field; unknown id and other tenant → `null`; second active
  row in (tenant, doctor, slot) → `SlotUnavailableError`; other tenant / other doctor → accepted;
  duplicate primary key → an error that is **not** `SlotUnavailableError`.
- **GREEN 1** (plain `INSERT` + tenant-scoped `SELECT … WHERE id = $1 AND tenant_id = $2`, no error mapping)
  - Command: `P -t 'create and findById|unique active slot'`
  - Result (this is the RED for the mapping): `× rejects a second active appointment for the same tenant, doctor and slot with SlotUnavailableError` ·
    `AssertionError: expected error: duplicate key value violates uniqu… { …(15) } to be an instance of SlotUnavailableError` ·
    `Tests  1 failed | 6 passed | 9 skipped (16)`
  - Why this is the *right* failure: PostgreSQL enforced BR3 (raw `23505`). The adapter did not yet
    translate it into the domain error. The duplicate-PK test already passed, because a raw `DatabaseError` is not a slot conflict.
- **GREEN 2**
  - Minimum implementation: `catch` → `error instanceof pg.DatabaseError && code === '23505' && constraint === 'unique_active_appointment'`
    → `new SlotUnavailableError()`, otherwise rethrow the original error.
  - Command + result: `P -t 'create and findById|unique active slot'` → `Tests  7 passed | 9 skipped (16)`
- **REFACTOR:** row → entity mapping moved to `src/infrastructure/appointment-row.ts`, with one shared column list.

### `listScheduledForDoctor` on PostgreSQL – filter + ascending order

- **RED:** the skeleton run above (`Error: not implemented: listScheduledForDoctor …`).
- **GREEN**
  - Minimum implementation: `WHERE tenant_id = $1 AND doctor_id = $2 AND status = 'scheduled' ORDER BY scheduled_at ASC`.
  - Command + result: `P -t 'listScheduledForDoctor'` → `Tests  2 passed | 14 skipped (16)`
- **Surviving mutant, then killed:** removing `ORDER BY` still passed (`Tests  2 passed | 14 skipped (16)`). On a
  table this small the planner reads through the partial index, which already returns rows sorted.
  Ordering only held by accident of the plan. New PostgreSQL-only test
  `orders the doctor schedule by ORDER BY, not by whatever plan the database picks` turns off
  index, bitmap and index-only scans on a dedicated client. With the mutant:
  `× orders the doctor schedule by ORDER BY …` ·
  `AssertionError: expected [ '2030-01-15T16:00:00.000Z', …(2) ] to deeply equal [ '2030-01-15T09:00:00.000Z', …(2) ]` ·
  `Tests  1 failed | 20 passed (21)`. Restored → `Tests  21 passed (21)`.

### BR5 / BR6 – `cancelIfScheduled` as one compare-and-set `UPDATE … RETURNING`, then a tenant-scoped read

- **Expected behavior:** contract cancel group (7 tests): `cancelled`, `already_cancelled`, `not_cancellable`
  (row unchanged), `not_found` for unknown id and for another tenant (row unchanged), slot release with a
  new id and both rows kept (BR6), a `cancelled` row never occupies a slot.
- **RED:** the skeleton run above (`Error: not implemented: cancelIfScheduled …`).
- **GREEN**
  - Minimum implementation: `UPDATE appointments SET status = 'cancelled' WHERE id = $1 AND tenant_id = $2 AND status = 'scheduled' RETURNING …`.
    With no row returned, `findById(tenantId, id)` decides: `null` → `not_found`, `cancelled` → `already_cancelled`,
    `completed` → `not_cancellable`. Exhaustive `switch`; `scheduled` there is unreachable and throws.
  - Command + result: `P` → `Tests  16 passed (16)` (whole contract on PostgreSQL).
- **REFACTOR:** none.

### PostgreSQL-only checklist (testing-strategy §5) – characterization tests

Each of these passed on its first run, because the behavior already existed (in PostgreSQL itself or in code driven
by the contract). They are kept because they pin facts the adapter depends on, and the mutation checks in M4 show each can fail.
- `round-trips a TIMESTAMPTZ with a non-zero millisecond component exactly` (`…14:00:00.123Z` in and out).
- `returns the same instant whatever the session time zone is` (`SET TIME ZONE 'America/Sao_Paulo'`).
- `maps 23505 on unique_active_appointment to SlotUnavailableError`.
- `lets a duplicate PRIMARY KEY (23505 on appointments_pkey) propagate unchanged, not as a slot conflict`.
- Command + result: `P` → `Tests  21 passed (21)`.

### Storage boundary – an unknown `status` from a row is rejected, not cast

- The guard in `toAppointment` was written with the adapter, before its test. That is a TDD slip, recorded honestly.
  Test `tests/unit/infrastructure/appointment-row.test.ts` › `rejects a status the domain does not know instead of casting it`.
- **RED (by removing the guard and casting):** `npx vitest run --project unit tests/unit/infrastructure` →
  `× rejects a status the domain does not know instead of casting it` · `AssertionError: expected [Function] to throw an error` ·
  `Tests  1 failed | 1 passed (2)`.
- **GREEN (guard restored):** `Tests  2 passed (2)`.

### M3 gate

- `npm run typecheck` → exit 0 · `npm run lint` → exit 0
- `npm run test:unit` → `Test Files  4 passed (4)` · `Tests  50 passed (50)` (contract on the fake included)
- `npm run test:integration` → `Test Files  2 passed (2)` · `Tests  27 passed (27)` (contract on PostgreSQL included)
- `npm run test:coverage:all` (unit + integration, v8, `src/**`) → `Tests  77 passed (77)` ·
  `Statements   : 98.8% ( 83/84 )` · `Branches     : 96.77% ( 30/31 )` · `Functions    : 100% ( 29/29 )` ·
  `Lines        : 98.8% ( 83/84 )`. The uncovered line is the unreachable `scheduled` branch after a cancel `UPDATE` that matched no row.

---

## M4 – Tenant isolation and concurrency (Node, PostgreSQL 16)

All commands run from `node/`. `I` = `npx vitest run --project integration tests/integration/tenant-isolation.test.ts`;
`K` = `npx vitest run --project integration tests/integration/concurrency.test.ts`;
`ALL` = `npx vitest run --project unit --project integration`.

**How to read this section.** M4 adds no production code. Tenant scoping, the partial index and the
compare-and-set cancel already exist from M3, so every M4 test **passed on its first run**. They are
characterization tests of the guarantees. Each guarantee's RED is shown by the **mutation checks** at the end:
the production code is broken on purpose, the test must fail for the expected reason, and the code is restored. No RED
below is presented as anything else.

### BR7 – Cross-tenant read, list and cancel are refused, and tenant A's row is byte-identical afterwards

- **Expected behavior:** tenant B gets `null` from `findById`, `[]` from `listScheduledForDoctor` (same doctor),
  `{kind:'not_found'}` from `cancelIfScheduled`. Through the service, B gets `AppointmentNotFoundError` for
  `getById` and `cancel`, with no notification. In every case, A's row compared as `row_to_json(a)::text` before and after is identical.
- **First run:** `I` → `Tests  4 passed (4)`.
- **RED via mutation** (see the table): removing `tenant_id = $2` from `findById` → 5 failures. Removing it from the
  cancel `UPDATE` → 3 failures, including `tenant B cancelling tenant A's id gets not_found, and A's row stays scheduled and unchanged`.

### BR3 – Naive concurrency (testing-strategy §6.1): 10 concurrent `service.create` for one slot

- **Expected behavior:** `Promise.allSettled` → exactly 1 fulfilled; 9 rejected, **all** `SlotUnavailableError`;
  exactly one `scheduled` row in the slot, whose id is the created one; exactly one confirmation, for that id.
- **First run:** `K` → `Tests  5 passed (5)` (whole file).
- **Limitation, as documented:** the launches overlap, but nothing forces the transactions to overlap inside PostgreSQL.
  This test proves the duplicate rule through the pool, not concurrency safety. The next test does that.

### BR3 – Rigorous barrier test (testing-strategy §6.2), real repository code on two checked-out clients

- **Setup** (`tests/integration/support/transactions.ts`): each session is a dedicated `PoolClient` with
  `SET lock_timeout = '5s'; SET statement_timeout = '10s'`, its `pg_backend_pid()`, then `BEGIN`. One
  `PostgresAppointmentRepository` is built per client.
- **Commit variant:** A `create(first)` (uncommitted) → B `create(second)` is started and its outcome captured with
  `settle()`, so no rejection goes unhandled → the test polls `pg_stat_activity` every 10 ms until B's
  `wait_event_type = 'Lock'`, with a 5000 ms deadline → A `COMMIT` → B's outcome is `SlotUnavailableError` →
  the only active id in the slot is `first.id`.
- **Rollback variant:** same, but A `ROLLBACK` → B resolves (`{ ok: true, value: undefined }`) → B `COMMIT` →
  the only active id is `second.id`. The index entry of an aborted transaction does not hold the slot.
- **Cancel variant:** A `cancelIfScheduled` (uncommitted, holds the row lock) → B `cancelIfScheduled` blocks
  (`Lock`) → A `COMMIT` → under READ COMMITTED, B's `UPDATE … AND status = 'scheduled'` re-checks the
  new row version, matches nothing, and the follow-up read reports `already_cancelled`.
- **First run:** included in `K` → `Tests  5 passed (5)`. Stability: `I` + `K` run 5 times in a row with
  `--reporter=verbose`, `Tests  9 passed (9)` each time (barrier tests ≈ 13–15 ms each).
- **RED via mutation:** dropping the partial index makes both create variants fail with
  `Error: backend 392 did not block on a lock within 5000 ms`. The barrier itself detects a missing guard.
  Removing `AND status = 'scheduled'` from the cancel `UPDATE` makes the cancel variant fail with
  `AssertionError: expected 'cancelled' to be 'already_cancelled'`.

### BR5 / ADR-0004 – 10 concurrent cancels through the service and the real repository: exactly one cancellation notice

- **Expected behavior:** all 10 `service.cancel` calls resolve with a `cancelled` appointment. The recording
  notifier holds exactly one `cancellation_notice`, for that id.
- **First run:** included in `K`.
- **RED via mutation** (compare-and-set without `status = 'scheduled'`):
  `× 10 concurrent cancels of one appointment: all succeed, exactly one cancellation notice` ·
  `AssertionError: expected [ …(10) ] to deeply equal [ Array(1) ]`. Ten notices instead of one.

### Mutation checks (testing-strategy §9), all applied to Node with `ALL`

Each mutation was applied by a script that asserts the pattern matched exactly once and prints the diff. The script ran `ALL`,
listed the failing test names, restored the file (`cmp` identical) and re-ran `ALL` → `Tests  86 passed (86)` every time.
The results are in the mutation table at the top of this log. Unmutated baseline: `Tests  86 passed (86)`.

### M4 gate (also re-runs M3)

- `npm run typecheck` → exit 0 · `npm run lint` → exit 0
- `npm run test:unit` → `Test Files  4 passed (4)` · `Tests  50 passed (50)`
- `npm run test:integration` → `Test Files  4 passed (4)` · `Tests  36 passed (36)`
- `npm run test:coverage:all` → `Tests  86 passed (86)` · `Statements   : 98.8% ( 83/84 )` · `Branches     : 96.77% ( 30/31 )` ·
  `Functions    : 100% ( 29/29 )` · `Lines        : 98.8% ( 83/84 )`. The only uncovered line is 82 of
  `postgres-appointment-repository.ts`, the unreachable `scheduled` branch.
- `npm run test:coverage` (unit only, domain + application) → `Statements   : 100% ( 52/52 )` · `Branches     : 100% ( 15/15 )`.

## M5 – Fastify HTTP layer, configuration, composition root, E2E (Node)

Raw outputs: `scratchpad/tdd/m5/*.txt` of the build session (`hN-red` / `hN-green` per cycle, `mut-*` per mutation).
HTTP component tests use `app.inject()` with the in-memory fake, the recording notifier, a fixed clock
(2030-01-15T13:00:00.000Z) and a static token table (`tests/support/http-harness.ts`); they run in the `unit` project
(`tests/unit/http/`). `buildApp` started as an empty Fastify instance, so every first RED below is an assertion on
the response, not a missing module.

### HTTP – `POST /appointments` creates: 201, success envelope, snake_case, `.sssZ` (BR1 at the boundary)

- **RED** `npx vitest run --project unit tests/unit/http/appointments-api.test.ts` → `AssertionError: expected 404 to be 201`
  (`Tests  1 failed (1)`). Right failure: no route yet.
- **GREEN** route that casts the body, `StaticTokenAuthAdapter` stripping `Bearer `, `success()` + `toAppointmentDto()` →
  `Tests  1 passed (1)`.
- **REFACTOR** later (see "Refactor" below).

### ADR-0003 – Unresolvable identity → 401 `UNAUTHENTICATED`, nothing persisted

- **Expected:** no header, unknown token, token without scheme, `Basic`, `Bearer ` with no token, trailing text, and an
  inherited object key (`Bearer constructor`) are all 401.
- **RED** `tests/unit/http/authentication.test.ts` → `AssertionError: expected 201 to be 401`, `Tests  7 failed (7)`.
  The handler created appointments for an unresolved tenant.
- **GREEN** `onRequest` hook in an encapsulated plugin (runs before body parsing), `HttpProblem.unauthenticated()`,
  strict `^Bearer (\S+)$` (scheme case-insensitive), lookup in a `Map` (not a plain object) → `Tests  8 passed (8)`.
- **Characterization (passed first run):** 401 on `GET /appointments/:id`, `GET /doctors/:id/appointments` and cancel,
  before the id is validated (`h14-first`, `Tests  91 passed (91)`). The hook already covered every route; its RED is the one above.

### HTTP – `GET /appointments/:id` returns the tenant's appointment in any status

- **RED** → `AssertionError: expected 404 to be 200` (`Tests  1 failed | 1 passed (2)`). **GREEN** route → `Tests  2 passed (2)`.

### BR7 (HTTP) – unknown id and another tenant's id: 404 `APPOINTMENT_NOT_FOUND`, byte-identical bodies

- **RED** → `AssertionError: expected 500 to be 404` (`Tests  1 failed | 2 passed (3)`): the domain error reached
  Fastify's default handler.
- **GREEN** `error-mapping.ts`: one table of domain error → status, code and a **fixed** message (so the body cannot
  vary with anything the caller cannot see) → `Tests  10 passed (10)`. The test compares `response.body` strings.

### HTTP – `GET /doctors/:id/appointments` (tenant + doctor + `scheduled` only, ascending; `[]` when none)

- **RED** → `expected 404 to be 200` (`Tests  1 failed | 3 passed (4)`). **GREEN** route → `Tests  4 passed (4)`.

### BR5 (HTTP) – cancel: 200 `cancelled`, repeated cancel 200, exactly one cancellation notice

- **RED** → `expected 404 to be 200` (`Tests  1 failed | 4 passed (5)`). **GREEN** route → `Tests  5 passed (5)`.

### ADR-0010 – Domain errors map to their status and code through one table, with no notification

- **Cases:** `scheduled_at` = now and past → 400 `SCHEDULED_AT_NOT_IN_FUTURE`; off-grid → 400 `SCHEDULED_AT_NOT_ALIGNED`;
  past **and** off-grid → `SCHEDULED_AT_NOT_IN_FUTURE` (order); slot taken → 409 `SLOT_UNAVAILABLE`; cancel `completed` →
  409 `INVALID_STATE_TRANSITION`.
- **RED** `tests/unit/http/domain-errors.test.ts` → `expected 500 to be 400` ×4, `expected 500 to be 409` ×2,
  `Tests  6 failed | 1 passed (7)`. The one that passed is the cross-tenant **cancel** 404 (byte-identical), already
  covered by the table entry from the BR7 cycle: a characterization test.
- **GREEN** four table rows → `Tests  19 passed (19)`.

### ADR-0010 – Unexpected errors → 500 `INTERNAL_ERROR`, generic message, details only in the log

- **RED** `tests/unit/http/unexpected-errors.test.ts` (stub repository failing with
  `connect ECONNREFUSED 10.0.0.7:5432 … appointments_pkey`) → the received body was Fastify's default
  `{ "error": "Internal Server Error", … }` (not the envelope, and its `message` carried the driver text);
  `Tests  4 failed (4)`.
- **GREEN** central error handler: known → mapped; unknown → `logger.error(…, { method, url, error })` + generic 500 →
  `Tests  23 passed (23)`. REFACTOR: `HttpStatus` constants replace literal status numbers.

### Contract §5 – Bodies that are not JSON → 400 `MALFORMED_REQUEST`; authentication still comes first

- **Cases:** invalid JSON, empty body declared as JSON, no body and no `Content-Type`, JSON text sent as `text/plain`,
  form-encoded. Plus: `application/json; charset=utf-8` is accepted, and invalid JSON without a token is 401.
- **RED** → `expected 500 to be 400` ×5 (`Tests  5 failed | 2 passed (7)`): Fastify's own 400/415 errors fell into the
  unknown-error branch. The two passing tests are characterizations (default parser + the existing hook).
- **GREEN** `request-body.ts`: Fastify's parsers are removed and one catch-all parser turns every body into
  `JsonBody` or `RejectedBody`, never failing the request; `requireJsonBody()` in the create handler throws
  `MALFORMED_REQUEST`. A route that ignores its body (cancel) is therefore never rejected for it → `Tests  30 passed (30)`.
- **Second cycle (body over 1 MiB):** RED → `expected 500 to be 400` (`FST_ERR_CTP_BODY_TOO_LARGE` unmapped). GREEN: any
  Fastify `FST_ERR_CTP_*` error → `MALFORMED_REQUEST`; `bodyLimit` set by a named constant → `Tests  31 passed (31)`.

### Contract §2 / §5 – Schema validation → 400 `VALIDATION_FAILED`, before the domain rules

- **Cases (21):** each field missing; `tenant_id` and an unknown field present; wrong types; malformed UUIDs (not a UUID,
  one digit short, in braces); `scheduled_at` without offset, with 4 fractional digits, date only, with a space, Feb 30,
  hour 24, offset `+24:00`; body is an array, `null`, a string. Plus: malformed `doctor_id` + past time →
  `VALIDATION_FAILED` (schema before domain).
- **RED** `tests/unit/http/validation.test.ts` → `Tests  22 failed (22)` with `expected 201 to be 400` (accepted
  unchecked), `expected 500 to be 400` (crashed on `null`), and wrong codes.
- **GREEN** `schemas.ts`: `z.strictObject` with a UUID regex (8-4-4-4-12 hex, any case) and a strict RFC 3339 parser
  (`rfc3339.ts`: explicit offset, ≤ 3 fraction digits, calendar and clock fields must exist) → `Tests  53 passed (53)`.
- **Honesty note:** two behaviors were written in this GREEN step ahead of their tests: lower-casing UUIDs and applying
  the offset (plus reading fraction digits as tenths/hundredths). The normalization tests added next passed on first run
  (`h12-first`, `Tests  5 passed | 5 skipped (10)`). Their REDs come from mutations (table above). One mutation
  (`padEnd` → `padStart`) **survived** them, because 5 ms and 500 ms are both off the grid. It was killed by new
  `parseRfc3339` unit tests (`tests/unit/http/rfc3339.test.ts`, 11 tests incl. year `0050`, which `Date.UTC` would map to 1950).

### Contract §5 – Malformed UUID path parameters → 400 `VALIDATION_FAILED`; an upper-case path id is accepted

- **RED** `tests/unit/http/path-params.test.ts` → `Tests  13 failed (13)` with `expected 404 to be 400` (looked up as is),
  `expected 200 to be 400` (doctor schedule answered `[]`), `expected 414 to be 400` (a 200-character id hit Fastify's
  `maxParamLength` of 100) and `expected 404 to be 200` (upper-case id).
- **GREEN** `validate(idPathParams, request.params)` in each route and `maxParamLength: 16_384` → `Tests  82 passed (82)`.

### Contract §4.4 – Cancel ignores its request body; BR9 at the HTTP layer

- **Characterization (passed first run, `h14-first`):** cancel with no body, `{}`, an empty JSON body, invalid JSON or
  `text/plain` → 200. RED by mutation: restoring Fastify's default parsers fails the empty-JSON and invalid-JSON cases
  (`expected 400 to be 200`). BR9: a notifier that throws still yields 201, the row exists, one error is logged with the
  `appointmentId`; the behavior lives in the service (M2), so this is a boundary characterization.

### Refactor (HTTP)

- `buildApp` exceeded 50 lines. Routes and the auth hook moved to `appointment-routes.ts`, error handling to
  `handleError()`. The hook switched to the callback form (`done(HttpProblem.unauthenticated())`) because
  `require-await` flagged the async form. `npx vitest run --project unit tests/unit/http/` → `Tests  91 passed (91)`;
  `tsc --noEmit` and `eslint .` clean.

### Configuration – `loadConfig` (APP_ENV, PORT, DATABASE_URL, FIXED_NOW, TEST_AUTH_TOKENS)

- **Expected:** a test-mode env yields the fixed clock and a token → tenant map (tenant UUIDs lower-cased); a production
  env without test settings is valid, and `PORT` defaults to 3000; `FIXED_NOW` or `TEST_AUTH_TOKENS` present (even empty)
  with `APP_ENV` other than exactly `test` → `ConfigError` naming the variable; invalid values are rejected by name;
  `DATABASE_URL` is never echoed.
- **RED** against a stub that returned an empty config → `Tests  23 failed (23)` (`expected '' to be 'test'`,
  `Error: expected loadConfig to throw a ConfigError`).
- **GREEN** `config.ts` → `Tests  23 passed (23)`.

### Infrastructure – `LoggingNotifier` (email stand-in), `JsonLogger`, `SystemClock`

- `LoggingNotifier` RED → `expected [] to deeply equal [ { …(2) } ]` ×2; GREEN → `Tests  2 passed (2)`. (The test was
  reshaped between RED and GREEN, from default parameters to an explicit `status` column, with the same assertions.)
- `JsonLogger` RED → `expected [] to have a length of 2 but got +0` and the Error serialization case; GREEN →
  `Tests  2 passed (2)`. Slip: its never-throw fallback was written in that GREEN without a test. The test was added
  afterwards and passed on its first run; its RED is the mutation in the table (`TypeError: Converting circular structure to JSON`).
- `SystemClock` RED (stub returned epoch 0) → `expected 0 to be greater than or equal to 1796502575698`; GREEN → full unit
  run `Tests  171 passed (171)`. `FixedClock` moved from `tests/support` to `src/infrastructure/clocks.ts` (the server uses it
  in test mode); `tests/support/fixed-clock.ts` re-exports it.

### E2E (spec §8.3) – real listener on port 0, real composition root, PostgreSQL 16 container, real dbmate migrations

Fixture: `tests/e2e/support/e2e-server.ts` builds the env (`APP_ENV=test`, `PORT=0`, `DATABASE_URL` from the container,
`FIXED_NOW=2030-01-15T13:00:00Z`, `TEST_AUTH_TOKENS`), runs it through `loadConfig`, and starts `startServer()` with a
recording notifier and a recording logger. Requests go over `fetch` to `127.0.0.1:<port>`. TRUNCATE runs before each test,
and the server (and with it the pool) is closed before the container stops.

- **Workflow** (`appointments-workflow.test.ts`): pre-RED with a `startServer` stub that rejected (`Error: not implemented`
  in `beforeAll`, scaffolding, not a behavioral RED). GREEN with the composition root (`server.ts`: pool → PostgreSQL
  repository → service; `FixedClock` when `FIXED_NOW` is set; token table or an empty one, i.e. fail closed) →
  `Tests  1 passed (1)`. The test asserts the rows in PostgreSQL after every step, and the exact confirmation and
  cancellation notices.
- **Error catalogue** (`error-catalogue.test.ts`, 17 tests), **tenant isolation** (3) and **concurrent booking**
  (10 POSTs → one 201, nine 409, one row, one confirmation) passed on their first run (`Tests  17 passed (17)`,
  `Tests  4 passed (4)`): the behavior was built and proven at lower levels. Their REDs at this level are the E2E
  mutations in the table: composition root ignoring `FIXED_NOW`, tenant filter removed from `findById` and from the cancel
  `UPDATE`, unique index made non-unique.
- **Database disappears under a running server** (`infrastructure-failure.test.ts`): container stopped after one booking →
  the idle pooled client's 57P01 is logged, `POST` and `GET` answer 500 `INTERNAL_ERROR` with no driver text, both are
  logged with their URL, and the process still answers a 400 afterwards. Passed first run. RED by mutation: without the
  pool `'error'` listener vitest reports `Unhandled Errors … terminating connection due to administrator command`.
- **Server process** (`server-process.test.ts`, spawns `node src/http/main.ts` like `npm start`): RED against a no-op
  `main.ts` → `expected +0 to be 1` (refusal cases) and `server process did not log "server listening"`,
  `Tests  3 failed (3)`. GREEN `main.ts` (config error → one stderr line, exit code 1; JSON log `server listening` with the
  port; SIGTERM/SIGINT → `app.close()` → pool closed → `server stopped`, exit 0) → `Tests  3 passed (3)`.

### M5 gate (re-runs M0–M4 suites)

- `npm run typecheck` → exit 0 · `npm run lint` → exit 0 (new rule: `src/http/**` may not import `pg`)
- `npm run test:unit` → `Test Files  16 passed (16)` · `Tests  171 passed (171)` · `Duration  461ms` (no Docker)
- `npm run test:integration` → `Test Files  4 passed (4)` · `Tests  36 passed (36)`
- `npm run test:e2e` → `Test Files  6 passed (6)` · `Tests  26 passed (26)` · `Duration  14.65s`
- `npm run test:coverage:all` (now unit + integration + e2e over `src/**`) → `Tests  233 passed (233)` ·
  `Statements   : 90.73% ( 284/313 )` · `Branches     : 92.53% ( 124/134 )` · `Functions    : 95% ( 95/100 )` ·
  `Lines        : 90.9% ( 280/308 )`. Uncovered: `src/http/main.ts` (0%: it runs in a child process in
  `server-process.test.ts`, which v8 coverage in vitest does not see), `server.ts` 52-53 (the non-TCP address guard) and
  the known unreachable line 82 of the PostgreSQL repository.
- `npm run test:coverage` (unit, domain + application) → `Statements   : 100% ( 52/52 )` · `Branches     : 100% ( 15/15 )`.
- README smoke check, by hand, against a throwaway `postgres:16-alpine` on a random host port: `npm run db:migrate` →
  `Applied: 20261205200623_create_appointments.sql`; `npm start` → `{"port":60761,…,"msg":"server listening"}`;
  `curl` create → 201 envelope with `"scheduled_at":"2030-01-15T14:00:00.000Z"`; SIGTERM → `"msg":"server stopped"`.
  It also showed Fastify's `FSTDEP022` deprecation for a top-level `maxParamLength`; moved to `routerOptions`, path-param
  tests re-run → `Tests  13 passed (13)`, no warning.

---

# Go

## M6a – Go domain, application, PostgreSQL adapter (`go/internal`)

All commands were run from `go/` with Go 1.27.4 (`go.mod`: `go 1.27`; module `github.com/andrecury/backend-testing-lab/go`; pgx v5.13.0, testcontainers-go v0.45.0, dbmate v2.38.2, google/uuid v1.6.0). Raw outputs of every step are numbered
`001`–`090` in the run's scratchpad (`tdd/m6a/`). `D` = `go test ./internal/domain/`, `A` = `go test ./internal/application/...`,
`I` = `go test -count=1 -tags=integration ./internal/infrastructure/postgres/` (Testcontainers `postgres:16-alpine`,
random host port). A compile error is a pre-RED; each first cycle in a package went through one, then a stub with the final
signature returning `errors.New("not implemented")` gave the behavioral RED.

### BR1 – `domain.Schedule` creates a valid future appointment with status `scheduled`

- **Expected behavior:** `now = 2030-01-15T13:00Z`, `scheduledAt = 14:00Z` → an `Appointment` with status `scheduled` and the input ids/instant.
- **RED**
  - Pre-RED: `D` → `no non-test Go files in …/internal/domain` · `[build failed]`. Fixed by adding `ids.go`, `status.go` and a `Schedule` stub.
  - Observed failure: `D` → `--- FAIL: TestSchedule_CreatesAValidFutureAppointmentWithStatusScheduled` · `Schedule() error = not implemented, want nil`
  - Why this is the *right* failure: package, type and signature exist; only the behavior is missing.
- **GREEN:** `Schedule` returns the value with `status: StatusScheduled`, ignoring `now`. `D` → `ok`.
- **REFACTOR:** none yet.
- **Trade-offs:** ids are distinct named string types (`TenantID`, `AppointmentID`, …), so swapping a tenant id and an
  appointment id in a call is a compile error; the UUID shape is checked at the HTTP boundary (M6b).

### BR2 – `scheduledAt` must be strictly later than the injected `now`

- **Expected behavior:** table `TestSchedule_RejectsAScheduledAtThatIsNotStrictlyLaterThanNow`: past, equal to `now`, and a 2030 slot judged by an injected 2040 `now` → `errors.Is(err, ErrScheduledAtNotInFuture)`.
- **RED (past row only):** `D` → `--- FAIL: …/in_the_past` · `Schedule() error = <nil>, want ErrScheduledAtNotInFuture`.
- **GREEN:** `if input.ScheduledAt.Before(now)` (deliberately the `<` minimum). `D` → `ok`.
- **RED (equal row added):** `D` → `--- FAIL: …/equal_to_now_(strictly_later_is_required)` · `Schedule() error = <nil>, want ErrScheduledAtNotInFuture`.
  The 2040-`now` row passed already (it is also a past instant); kept as documentation of "the injected clock decides".
- **GREEN:** `if !input.ScheduledAt.After(now)`. `go test -v` → all three rows `--- PASS`.
- **REFACTOR:** none.

### D1 / ADR-0008 – the 15-minute slot grid, evaluated on the instant

- **Expected behavior:** table `TestSchedule_EnforcesTheFifteenMinuteSlotGrid`: minutes off the grid, non-zero seconds,
  milliseconds, nanoseconds, and a local `:00` that is `:40` in UTC (`+05:20`) → `ErrScheduledAtNotAligned`; `:15`, `:30`,
  `:45` and a `+05:30` local `:00` (`:30` UTC) accepted. `SlotMinutes == 15` (scaffolding: the constant and the sentinel error).
- **Wrong RED, corrected:** the first run failed the `+05:20` row with `Schedule() error = scheduled_at must be later than now`:
  my test data (`14:00+05:20` = `08:40Z`) was in the past, so the future rule fired. Test bug, not behavior; changed to
  `20:00+05:20` (`14:40Z`).
- **RED:** `D` → five rows fail with `Schedule() error = <nil>, want scheduled_at is not aligned to the slot grid`.
- **GREEN:** `IsAlignedToSlotGrid(t) = t.Truncate(SlotDuration).Equal(t)`, checked after the future rule. `D` → `ok`.
- **Trade-offs:** `Truncate` works on the absolute instant since the zero time (itself a slot boundary) and Go time has no
  leap seconds, so no epoch-modulo arithmetic (and no `UnixNano` overflow outside 1678–2262) is needed.

### Contract §5 – validation order: future rule before the grid (characterization)

- `TestSchedule_ReportsTheFutureRuleFirstForAPastAndMisalignedInstant` passed on its first run (`--- PASS`): the order came
  from the BR2/D1 cycles. RED shown by mutation (checks swapped): `Schedule() error = scheduled_at is not aligned to the slot grid, want ErrScheduledAtNotInFuture`.

### Value semantics – the instant is normalized to UTC, so equal appointments compare equal with `==`

- **RED:** `D` → `ScheduledAt().Location() = -03:00, want UTC` · `appointments for the same instant differ: {… loc:<nil>} != {… loc:0x1fae6264a230}`.
- **GREEN:** `scheduledAt: input.ScheduledAt.UTC()` (also strips the monotonic reading). `D` → `ok`.
- **Trade-offs:** this is what lets every Go test (and the contract suite) compare whole `Appointment` values with `==`,
  including values read back from PostgreSQL (pgx returns `time.Local`).

### Storage boundary – `domain.Restore` rehydrates without creation rules and refuses an unknown status

- **RED:** stub `Restore` → `Restore() error = not implemented` (3 rows) and `Restore() error = not implemented, want ErrUnknownStatus`.
- **GREEN:** `Status.IsKnown()` guard (`fmt.Errorf("%w: %q", ErrUnknownStatus, …)`), then the value in UTC. `D` → `ok`.
- **REFACTOR:** `Schedule` and `Restore` share `fromProps`. `go test ./internal/domain/ && go vet ./internal/domain/` → `ok`.
- **Trade-offs:** in Go the unknown-status guard lives in the domain (Node put it in the row mapper), so the PostgreSQL
  scanner cannot cast a bad row into an `Appointment` either.

### BR5 / ADR-0004 – the cancel transition table (`Appointment.Cancel`)

- **scheduled → cancelled, `Transitioned: true`, receiver unchanged:** RED `Cancel() error = not implemented` → GREEN
  `withStatus` on a value receiver (the copy is the immutability). `D` → `ok`.
- **cancelled → cancelled, `Transitioned: false`:** RED `Cancel() = (status "cancelled", transitioned true), want ("cancelled", false)` → GREEN early return. `D` → `ok`.
- **completed → `*InvalidStateTransitionError{From: completed, To: cancelled}`** (`errors.Is(err, ErrInvalidStateTransition)`
  and `errors.As`): RED `Cancel() error = <nil>, want ErrInvalidStateTransition` → GREEN `switch` with `default` returning the
  typed error, plus its `Is` method. `go test … && go vet …` → `ok`.
- **Trade-offs:** Go has no exhaustive switch; `default` covers `completed` and anything else, and `Restore` already refuses
  unknown statuses. The error's `Error()` text naming both statuses was asserted later (mutation row).

### Repository contract suite on the in-memory fake (`apptest.RunRepositoryContract`)

The fake was driven one test at a time through the same 16-test contract as Node (`TestInMemoryRepository_SatisfiesTheRepositoryContract`):

| Test added | RED (excerpt) | GREEN |
|---|---|---|
| created appointment returned by id, field for field (`==`) | `Create() error = not implemented` | map under a `sync.Mutex`, find by id |
| unknown id → not found, no error | passed first run (characterization) | — |
| another tenant's id → not found | `FindByID(bbbb…, …) = ({… tenantID:aaaa…}, found true, err <nil>), want not found` | tenant check in `findLocked` |
| second active (tenant, doctor, slot) → `ErrSlotUnavailable` | `Create() error = <nil>, want ErrSlotUnavailable` | conflict on doctor + instant (minimum) |
| same doctor and slot, other tenant → allowed (+ other doctor) | `Create() error = the doctor already has an active appointment in this slot` | tenant in the slot key |
| duplicate id in a free slot → an error that is NOT `ErrSlotUnavailable` | `Create() error = <nil>, want a non-nil error that is not ErrSlotUnavailable` | `errDuplicateID` (plays the PK violation) |
| cancelled/completed rows never occupy a slot | `Create() error = the doctor already has an active appointment in this slot` | only `scheduled` rows conflict (the partial index) |
| list: tenant + doctor + scheduled, ascending | `ListScheduledForDoctor() error = not implemented` | filter + `slices.SortFunc` |
| list: empty, **non-nil** slice | passed first run (characterization) | — |
| cancel scheduled → `CancelOutcomeCancelled` | `CancelIfScheduled() error = not implemented` | minimal: cancel by id |
| repeat → `AlreadyCancelled`; completed → `NotCancellable` unchanged; unknown → `NotFound`; other tenant → `NotFound`, A unchanged; slot released | four failures, e.g. `outcome = (kind 1, status "cancelled"), want (CancelOutcomeAlreadyCancelled, cancelled)` and `CancelIfScheduled() error = cannot transition an appointment from completed to cancelled`; the slot-release test passed (characterization) | compare-and-set under the lock, tenant-scoped |

Result: `go test -v ./internal/application/...` → 20 `--- PASS` lines (16 tests + 4 groups). The "empty list is non-nil"
assertion is Go-specific: it keeps `[]`, not `null`, in the future JSON response.

### `AppointmentService` (unit, fake + recording doubles)

- **BR1 through the service** (fresh v4 id, persisted): RED `Create() error = not implemented` → GREEN `Schedule` + `Repository.Create`. `A` → `ok`.
- **ADR-0005 – exactly one confirmation, only after persistence (checked inside the notifier's `Observe` hook):**
  RED `notifications = [], want [{Kind:confirmation …}]` → GREEN `_ = Notifier.RequestConfirmation(…)` after the insert.
- **BR8 + domain rules before persistence:** both passed on their first run (characterization; the early returns already
  existed). RED shown by mutation (notify before create): `the confirmation was requested before the appointment was persisted` and
  `notifications = [{Kind:confirmation …}], want none`.
- **BR9 – notifier fails → success, one log entry with `notification`, `appointment_id`, `error`:** RED
  `log entries = [], want exactly one` → GREEN `notifyBestEffort` (`Logger.ErrorContext`, which `*slog.Logger` satisfies as is).
- **GetByID** (any status; unknown and other tenant → `ErrAppointmentNotFound`): RED `GetByID() = (…, not implemented)` ×3 → GREEN.
- **ListScheduledForDoctor:** RED `ListScheduledForDoctor() = ([], not implemented), want [early, late]` → GREEN delegation.
- **Cancel, scheduled → one cancellation notice:** RED `Cancel() = (…, not implemented)` → GREEN (minimal: notify every outcome).
- **Cancel outcomes without a transition (repeat, completed, unknown, other tenant) request no notice**, plus **an outcome kind
  the service does not know is an error** (stub repository returning the zero `CancelOutcome`): RED, e.g.
  `cancellation notices = [{Kind:cancellation_notice …}], want none`, `Cancel() error = <nil>, want *InvalidStateTransitionError{completed → cancelled}`,
  `Cancel() error = <nil>, want an unexpected-outcome error` → GREEN `switch outcome.Kind` with a `default` that returns
  `errUnexpectedCancelOutcome`. `go test ./internal/... && go vet ./internal/...` → 3× `ok`.
- **Slip (honest):** BR9 for the cancellation notice and "repository failures propagate unchanged" (`FailingRepository`)
  passed on their first run: `notifyBestEffort` and the `if err != nil { return … }` lines were written in earlier GREEN steps
  ahead of their own tests. Logged as characterization.

### ADR-0007 – the shared `db/migrations` applied by dbmate's **Go library**

- **Expected behavior:** after `pgtest.Start`, `schema_migrations` holds `20261205200623`.
- **RED** (`pgtest.Migrate` as a no-op stub): `I` → `TRUNCATE appointments: ERROR: relation "appointments" does not exist (SQLSTATE 42P01)`.
  Before that line the run shows the real lifecycle: `Creating container for image postgres:16-alpine` · `Waiting for … log message
  "database system is ready to accept connections" (occurrence: 2), port 5432/tcp to be listening` · `Container is ready` ·
  after the test `Container stopped` · `Container terminated`.
- **GREEN:** `dbmate.New(url)` with `MigrationsDir = [<repo>/db/migrations]` (found from the source file, not the cwd),
  `AutoDumpSchema = false`, `Log = io.Discard`, driver `github.com/amacneil/dbmate/v2/pkg/driver/postgres`. `I` → `ok … 1.923s`.
- **Characterization (passed first run; the SQL is M3's):** partial unique index definition from `pg_indexes`; `CHECK`
  rejects `'archived'` with 23514; `Rollback()` drops the table and `Migrate()` re-applies it on a container of its own
  (`pgtest.StartForTest`, `--- PASS … (1.36s)`).
- **Lifecycle design:** one container per package in `TestMain` (fails loudly with "integration tests need Docker (no
  in-memory fallback)" and exit 1 when it cannot start); each test gets its own `pgxpool` on a `TRUNCATE`d table, closed in
  `t.Cleanup`, so every pool is closed before `TestMain` terminates the container. `StartForTest` registers
  `Terminate` **before** `pool.Close` (cleanups are LIFO), and every cleanup uses a fresh `context.Background()` with a timeout.

### PostgreSQL adapter (`internal/infrastructure/postgres`, pgx/v5) – contract suite on real PostgreSQL 16

- **RED** (all methods stubbed): `I` → `16 FAIL` (leaf subtests), e.g. `contract.go:238: Create() error = not implemented`.
- **GREEN, step 1 – `Create` + tenant-scoped `FindByID`, no error mapping yet:** the three create/find tests and four of
  the five slot tests pass; the real constraint shows up in the RED that drives the mapping:
  `Create() error = insert appointment: ERROR: duplicate key value violates unique constraint "unique_active_appointment" (SQLSTATE 23505), want ErrSlotUnavailable`.
- **GREEN, step 2 – map only `23505` + `ConstraintName == "unique_active_appointment"` via `errors.As(err, &*pgconn.PgError)`:**
  the five slot tests `--- PASS`. Unit test `TestIsActiveSlotConflict` (no Docker; PK 23505, other SQLSTATE naming the index,
  non-PG error, nil, wrapped) written after the mapping: characterization, killed by the "every 23505" mutation.
- **GREEN, step 3 – list** (`ORDER BY scheduled_at ASC`, `pgx.CollectRows`, which returns a non-nil empty slice): both list tests `--- PASS`.
- **GREEN, step 4 – cancel:** `UPDATE … WHERE id = $1 AND tenant_id = $2 AND status = 'scheduled' RETURNING …`; on
  `pgx.ErrNoRows`, a tenant-scoped read explains why. `go vet -tags=integration ./...` + contract → `16 PASS:`.
- **PostgreSQL-only, characterization:** duplicate primary key propagates as `*pgconn.PgError` 23505 on `appointments_pkey`;
  a session in `America/Sao_Paulo` reads back the same instant in UTC; ordering holds with index scans disabled
  (plan-independent ORDER BY test, written up front this time because Node's mutation run had shown the contract alone
  cannot kill a missing ORDER BY); a closed pool yields errors, never "not found" / `CancelOutcomeNotFound` / `ErrSlotUnavailable`.

### BR7 – tenant isolation (repository and service, real PostgreSQL)

- `TestTenantIsolation_RepositoryRefusesCrossTenantAccess` (B's find / list / cancel of A's id → not found / empty /
  `CancelOutcomeNotFound`; A's `row_to_json` text byte-identical) and `TestTenantIsolation_ServiceAnswersCrossTenantAccessLikeAnUnknownID`
  (B's `GetByID` and `Cancel` of A's id and of a random id → `ErrAppointmentNotFound`; row identical; 0 notices) passed on
  their first run: the tenant predicates came from the adapter cycles. REDs by mutation (table): tenant filter removed from
  `findByIDSQL` and from the cancel `UPDATE`.

### BR3 / ADR-0004 – concurrency on real PostgreSQL

- **Naive** (`TestConcurrency_NaiveConcurrentCreatesForOneSlotBookItOnce`): 10 goroutines wait on a closed-later `start`
  channel, then call `service.Create` for one slot → 1 success, 9 `ErrSlotUnavailable`, 1 scheduled row, 1 confirmation.
- **10 concurrent cancels** through the service → no errors, exactly 1 cancellation notice.
- **Barrier-coordinated creates** (two `pgx.Tx`, the real repository inside each): A inserts and holds its uncommitted
  index entry; B's insert runs in a goroutine; the test polls `pg_stat_activity` for B's pid (`tx.Conn().PgConn().PID()`)
  until `wait_event_type = 'Lock'` with a 5 s deadline (`SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '10s'`
  so a broken run fails fast). Variant *commit*: B gets `ErrSlotUnavailable`. Variant *rollback*: B's insert succeeds and commits.
- **Barrier-coordinated cancels:** A's compare-and-set holds the row lock; B's cancel is seen blocked; after A commits, B
  reports `CancelOutcomeAlreadyCancelled` (READ COMMITTED re-check).
- All passed on their first run, also under `-race` (`go test -count=1 -race -v -tags=integration -run Concurrency` →
  4 `--- PASS`, no `DATA RACE`). REDs by mutation: non-unique index (naive: `10 succeeded, 0 ErrSlotUnavailable`; barriers:
  `backend 92 did not block on a lock within 5s`) and the cancel `UPDATE` without `status = 'scheduled'`
  (`cancellation notices = 10, want exactly 1`).
- **What `-race` does and does not prove:** it found no unsynchronized Go memory access in the fake, the recording doubles
  or the goroutine fan-out. It says nothing about double booking; the constraint and the barrier tests do.

### Lint – golangci-lint 2.15.0 (Homebrew), `go/.golangci.yml`

- Linters on top of the defaults: `depguard` (the dependency rule: `internal/domain` may not import `net/http`,
  `database/sql`, pgx or other project packages; `internal/application` may not import HTTP, SQL, pgx, Testcontainers or
  infrastructure), `errorlint`, `gocritic`, `misspell`, `nolintlint`, `unconvert`; formatters `gofmt`, `goimports`.
  Integration-tagged files are linted (`run.build-tags: [integration]`).
- First run: 1 issue, `errorlint: non-wrapping format verb for fmt.Errorf` in `pgtest.joinTerminate` → `errors.Join`. Then `0 issues.`
- The depguard rule was proven by mutation (domain importing `net/http`, table row).

### M6a gate

- `go vet ./... && go test ./... && go test -count=1 -tags=integration ./... && go test -race ./... && go test -race -count=1 -tags=integration ./...`
  → `exit=0`; `go test -count=1 -tags=integration ./...` → `ok …/internal/infrastructure/postgres 2.950s`;
  `-race -count=1 -tags=integration` → `ok …/internal/infrastructure/postgres 4.790s`; `pgtest` → `[no test files]`.
- `go vet -tags=integration ./...` → clean. `golangci-lint run ./...` → `0 issues.`
- Test count (`go test -count=1 -json`, test functions + subtests): unit `79 pass`; unit + integration `116 pass`; 0 fail.
- Coverage (`-coverpkg`, blocks merged across test binaries): unit run over domain + application → **100% (54/54
  statements)**; unit + integration over all of `internal/` → `total: 90.8%`, production code **96.9% (94/97)**: domain 100%
  (27/27), application 100% (27/27), postgres 93.0% (40/43). Uncovered: a scan error inside `pgx.CollectRows`, a failure of
  the explaining read after a cancel that matched no row, and the unreachable `default` of `outcomeWithoutTransition`
  (statuses only move forward). Test helpers: `apptest` 91.0%, `pgtest` 78.4%.

## M6b – Go HTTP layer, composition root, E2E, and the shared `conformance/` suite

All Go commands ran from `go/` (Go 1.27.4), the conformance commands from `conformance/` (Node 26, Vitest 5.1.2). Raw outputs
are numbered `001`–`070` in the run's scratchpad (`tdd/m6b/`). `H` = `go test ./internal/httpapi/`. Component tests use
`httptest.NewRecorder` over the in-memory fake, `apptest.FixedClock` (2030-01-15T13:00Z) and the recording doubles; E2E tests
(`internal/server`, `//go:build integration`) use the real composition root behind `httptest.NewServer` and a Testcontainers
PostgreSQL 16 with the real migrations. A compile error is a pre-RED; a stub with the final signature gave each behavioral RED.

### HTTP – `POST /appointments` creates: 201, success envelope, snake_case, `.sssZ` (BR1 at the boundary)

- **RED** `H -run TestCreate_Returns201` → `status = 404, want 201; body 404 page not found` (no route): the right failure.
- **GREEN** route + envelope + DTO with `timestampLayout = "2006-01-02T15:04:05.000Z07:00"` (minimal: errors ignored) → `ok`.

### ADR-0003 – Unresolvable identity → 401 `UNAUTHENTICATED` on every endpoint, before the body; scheme case-insensitive

- **RED** 8 header shapes × 5 endpoints: `status = 201, want 401` on create, `status = 404, want 401` on the other routes (not
  registered yet, so partly a routing RED; honest note).
- **GREEN** `authenticated` wrapper on every route, `bearerPattern = ^(?i:Bearer) (\S+)$`, `StaticTokenAuth` over a cloned map.
  The case-insensitive scheme test was moved from the list route to create so that it did not need an unwritten route. `H` → `ok`.

### HTTP – `GET /appointments/{id}` (any status) and BR7 byte-identical 404s

- **RED** `status = 501, want 200` ×3 and `status = 501, want 404` → **GREEN** route + the error table's first row
  (`ErrAppointmentNotFound` → 404). The generic 500 fallback was written in this step ahead of its own test (slip; its test below).

### HTTP – `GET /doctors/{id}/appointments` (tenant + doctor + `scheduled` only, ascending; `[]` when none)

- **RED** `status = 501, want 200` and `body = , want {"success":true,"data":[],"error":null}` → **GREEN** route with a
  non-nil `make([]appointmentDTO, 0, n)` so the empty list encodes as `[]`.

### BR5 / D2 (HTTP) – cancel: 200, idempotent repeat, one notice; completed → 409; other tenant → identical 404; body ignored

- **RED** `Content-Type = "", want application/json` (501 stub), `status = 501, want 409`, `status = 501, want 404`, 4× body
  variants `status = 501 … want 200 cancelled` → **GREEN** route + `ErrInvalidStateTransition` → 409 row. The handler never reads
  the cancel body.

### ADR-0010 – Domain errors through one table; a rejected create requests no confirmation

- **RED** equal to now / past / off-grid / past+off-grid: `status = 201, want 400`; occupied slot: `status = 201, want 409`.
  BR4 (another tenant books the same slot) passed first run (characterization).
- **GREEN** create maps errors; table rows for `ErrScheduledAtNotInFuture`, `ErrScheduledAtNotAligned`, `ErrSlotUnavailable`.

### ADR-0010 – Unexpected errors → 500 `INTERNAL_ERROR`, generic message, details only in the log; panics too

- **RED** `log entries = [], want exactly one unexpected-error entry` ×4 (the 500 itself already came from the earlier fallback).
  BR9 at the HTTP layer (notifier fails → 201, logged) passed first run: the service already does it (characterization).
- **GREEN** `api.fail`: `mapError` returns `known=false` → `Logger.ErrorContext("unexpected error while handling a request",
  "method", …, "url", …, "error", err)`.
- **Panic RED** (`panickingRepository`): `panic: index out of range [3] with length 3 [recovered, repanicked]` → **GREEN**
  `recoverPanics` middleware (re-panics `http.ErrAbortHandler`) → 500 in the envelope + one log entry.

### Contract §5 – Bodies that are not one JSON document → 400 `MALFORMED_REQUEST`

- **RED** 9 cases: e.g. `text/plain` / no Content-Type / `application/jsonx` / 1 MiB + 1 / two JSON documents →
  `status = 201, want 400`; no body / whitespace / invalid JSON → `error = {Code:SCHEDULED_AT_NOT_IN_FUTURE …}, want code
  MALFORMED_REQUEST`. The accepted variants (charset, upper-case media type, exactly 1 MiB) passed first run (lenient code).
- **GREEN** `readJSONBody`: media type before `;` compared with `EqualFold` (like Node, not `mime.ParseMediaType`, which also
  rejects malformed parameters), `http.MaxBytesReader(…, 1<<20)`, empty → malformed, `json.Valid` (rejects trailing data).

### Contract §2 / §5 – Schema validation → 400 `VALIDATION_FAILED`, before the domain rules; strict RFC 3339; lower-case UUIDs

- **RED** 16 schema cases (array, null, `{}`, missing field, `tenant_id`, unknown field, `DOCTOR_ID`, null/number values, bad
  UUID forms, invalid id + past instant) and 12 timestamp shapes (`2030-01-15t14:00:00z`, Feb 30, hour 24, leap second, 4 fraction
  digits, `+24:00`, `+0100`, `.Z`, leading space …): `status = 201, want 400` or `error = {Code:SCHEDULED_AT_NOT_IN_FUTURE …},
  want code VALIDATION_FAILED` (28 subtests failed).
- **Wrong test (honest):** the upper-case UUID test first used `Doctor1`, which is all digits, so `ToUpper` changed nothing and it
  passed. Fixed with a hex id; then RED `DoctorID:ABCDEF01-2345-4678-89AB-CDEF01234567` ×3.
- **GREEN** `validateCreate`: decode into `map[string]json.RawMessage`, exactly the three keys (`encoding/json` struct decoding
  matches field names case-insensitively, so `DisallowUnknownFields` alone would accept `DOCTOR_ID`), each value a non-null
  string; `parseUUID` (8-4-4-4-12 regex, lower-cased); `ParseRFC3339` (the contract regex first, then `time.Date` round-trip for
  the calendar). Offsets and `.5` = 500 ms passed first run with `time.Parse` already (characterization).
- **`ParseRFC3339` unit tests** passed first run (characterization); the fraction mutation below proves they can fail.

### Contract §5 – Malformed path ids → 400 `VALIDATION_FAILED` (never reaching PostgreSQL's 22P02); upper-case path ids accepted

- **RED** 15 subtests (5 ids × 3 routes over a `FailingRepository`): `status = 500, want 400`; upper-case path id:
  `status = 404 … want 200` → **GREEN** `pathID` helper used by the three routes.

### Configuration – `httpapi.LoadConfig` (same names and rules as Node's `loadConfig`)

- **RED** stub returning `Config{}`: 22 config errors missing (`error = <nil>, want a *ConfigError naming …`) plus both
  happy-path tests → **GREEN** `LoadConfig(lookup)`: APP_ENV required, PORT `^\d+$` ≤ 65535 (default 3000), DATABASE_URL
  `^postgres(ql)?://`, `testOnly` refusal outside `APP_ENV=test`, FIXED_NOW via `ParseRFC3339`, TEST_AUTH_TOKENS JSON object
  (rejects `null`, arrays, non-UUID tenants, empty or whitespace tokens; lower-cases tenants). No value is ever echoed.

### Infrastructure – `clock.System` / `clock.Fixed`, `notify.LoggingNotifier` (email stand-in)

- **RED** `Now() = 0001-01-01 …; want 2030-01-15 13:00:00 +0000 UTC twice`, `log output "" is not one JSON line` ×2 →
  **GREEN**. The notifier logs `"<kind> requested (email stand-in: logged, not sent)"` with `notification`, `appointmentId`,
  `tenantId`, `doctorId`, `patientId`, `scheduledAt`: the same message and keys as Node, which the conformance suite relies on.

### Composition root and process – `server.Run`, `server.Compose`, `cmd/api`

- **Config refusal RED** `Run() = 0, stderr "", stdout ""; want 1, one line naming FIXED_NOW` (×3) → **GREEN** one
  `configuration error: …` line on stderr, exit 1.
- **E2E workflow pre-RED** `Compose: not implemented` (stub) → **GREEN** `Compose` (pgxpool with a 5 s connect timeout, pgx
  repository, `clock.Fixed` when FIXED_NOW is set, `LoggingNotifier` unless overridden, `StaticTokenAuth`) → `ok`.
- **Serving RED** `the server exited without logging "server listening"` (in-process `Run`) and `exit 0, stderr "" … want 1`
  for the built binary (empty `main`) → **GREEN** `serve`: listen on `0.0.0.0:PORT`, log `server listening` with the real port,
  `http.Server.Shutdown` (30 s bound) when the context ends, pool closed after, `server stopped`; `cmd/api` wires
  `signal.NotifyContext(SIGTERM, SIGINT)`. `-v` → all 13 `internal/server` tests `PASS`.
- **Slip (honest):** `NewJSONLogger` (lower-case levels via `ReplaceAttr`) was written in the Compose step ahead of its test;
  its test passed first run.

### E2E (`internal/server`, integration tag) – mirrors the Node E2E list

- Workflow; error catalogue (16 cases, rows byte-identical before/after); `SLOT_UNAVAILABLE` without database details; tenant
  isolation ×3 (byte-identical 404s, empty list for B, BR4); 10 concurrent POSTs → one 201, nine 409, one row, one confirmation;
  database loss → 500 without leaks, two logged errors with their urls, still serving; in-process `Run` (serves, logs the email
  stand-in, exits 0); the built binary refuses to start (FIXED_NOW, TEST_AUTH_TOKENS) and exits 0 on SIGTERM.
- All except the workflow and the process tests passed on their first run (the behavior came from the component-tested layers):
  characterization, with REDs from the system-clock mutation and the conformance mutations.
- **Fix during the run:** the concurrency test first called `t.Fatalf` from goroutines through the HTTP helper; it now uses
  `callURL` (returns an error) and joins the errors on the test goroutine.

### Conformance suite (`conformance/`, TypeScript + Vitest, black-box over HTTP)

- **Design:** `globalSetup` starts one `postgres:16-alpine` container, applies `db/migrations` with the npm `dbmate` binary
  (`?sslmode=disable`) and prepares the target: `TARGET=node` runs `node node/src/http/main.ts`, `TARGET=go` builds
  `go build -o <tmp>/api ./cmd/api`. Each test file spawns its own server process (`APP_ENV=test`, `PORT=0`, `FIXED_NOW`,
  `TEST_AUTH_TOKENS`, `DATABASE_URL`, plus `PATH` only), reads the port from the `server listening` line, and TRUNCATEs between
  tests. Notifications are observed black-box through the email stand-in's log lines; `flushLogs()` books a sentinel appointment
  and waits for its confirmation line, so "no second notice" is deterministic (stdout is one ordered stream).
- **First runs:** endpoints `Tests  1 failed | 11 passed (12)` on Node: a wrong test (`2030-01-15T14:00:00+05:30` is 08:30Z,
  before FIXED_NOW, so it was rejected); fixed to `20:00+05:30`. Then every file passed on **both** servers on its first run
  (`68 passed` error catalogue, `14 passed` cancel/isolation/concurrency, `9 passed` process/database failure). An ad-hoc probe of
  JSON edge cases (`__proto__` key, duplicate keys, an escaped key name, a BOM, `application/json, text/plain`) also gave identical
  status codes on both; the contract-defined ones (`__proto__` → unknown field, two media types → not `application/json`) were
  added to the catalogue. **No Node/Go divergence was found** *(corrected after review: false. The suite then had no
  case for a cancel body over 1 MiB (Node 400, Go 200), an unparseable `postgres://` DATABASE_URL (Node listened, Go
  exited with a stdout line), or a timestamp normalizing to year 10000 (Node `+010000-…`, Go `10000-…`); see
  "Review fixes" at the end)*; the suite's power comes from the mutation rows above (4 Go
  mutations and 1 Node mutation each turned it red).
- **Gate:** `npm ci` → `added 225 packages`; `npm run conformance:node` → `Test Files  7 passed (7)` · `Tests  107 passed (107)`;
  `npm run conformance:go` → `Test Files  7 passed (7)` · `Tests  107 passed (107)`.

### M6b gate

- `go vet ./... && go vet -tags=integration ./... && golangci-lint run ./...` → `0 issues.` (exit 0). A new depguard list
  `httpapi` forbids `database/sql`, pgx and `internal/infrastructure` in the HTTP layer (proven by the mutation row above).
- `go test ./...` → 9 packages `ok` (`cmd/api [no test files]`); `go test -count=1 -tags=integration ./...` → `ok …/postgres 3.518s`,
  `ok …/server 4.416s`; `go test -race -count=1 ./...` → all `ok`; `go test -race -count=1 -tags=integration ./...` →
  `ok …/postgres 4.550s`, `ok …/server 5.116s`, no `DATA RACE`.
- Test count (`go test -count=1 -json`, test functions + subtests): unit `237 pass`; unit + integration `303 pass`; 0 fail.
- Coverage (`-coverpkg=./internal/...`, blocks deduplicated across test binaries): production code **95.4% (353/370)**: domain,
  application, clock, notify 100%; httpapi **98.6% (204/207)**; postgres 93.0% (40/43); server **80.7% (46/57)**. Uncovered:
  the `json.Marshal` failure branch of `writeJSON`, the `http.ErrAbortHandler` re-panic, `Compose`/listen/serve/shutdown error
  returns, and the `clock.System` branch of the composition root (the process tests run it in a child process, which `-cover`
  does not see; `cmd/api/main.go` likewise). Test helpers: apptest 91.0%, pgtest 78.4%.

---

## M7 – CI workflow and the clean-checkout proof

M7 adds no production behavior, so it has no RED/GREEN cycle. Its infrastructure behaviors are checked by executed
commands; the full table is in [verification.md](verification.md).

### M7 – The CI workflow is valid, and its linter catches mistakes

- **Expected behavior:** `.github/workflows/ci.yml` passes `actionlint` (with shellcheck on every `run:` script), and a
  broken workflow does not.
- **Evidence:** `actionlint` (repository root) → exit 0, no output. Two mutations (rows above) turned it red: an undefined
  matrix property (`[expression]`) and an unquoted variable plus a bare glob in a `run:` script (`SC2086`, `SC2035`).
- **Trade-offs:** actionlint checks syntax, expressions, and shell. It cannot prove that the pinned majors
  (`actions/checkout@v7`, `setup-node@v7`, `setup-go@v7`, `upload-artifact@v7`, `golangci-lint-action@v9`) accept these
  inputs. The inputs were checked against each action's `action.yml` at those tags (`gh api …/contents/action.yml?ref=v7`).

### M7 – Every suite passes from a fresh clone with empty caches

- **Expected behavior:** someone who clones the repository and has Node 26, Go 1.27 and Docker can run every CI command
  with no hidden local state (no installed `node_modules`, no Go test cache, no module cache).
- **Evidence:** `git clone` of `450f79b` into `mktemp -d`, with `npm_config_cache`, `GOMODCACHE`, `GOCACHE` and
  `GOLANGCI_LINT_CACHE` pointed at empty directories; 21 steps, all exit 0. Node: `Tests  171 passed (171)` unit,
  `Tests  36 passed (36)` integration, `Tests  26 passed (26)` E2E, `Tests  233 passed (233)` with coverage of `src/` (Statements
  90.73% (284/313)). Go: `0 issues.`, `ok …/postgres 4.514s`, `ok …/server 5.655s`, race run with no `DATA RACE`, 303
  passing tests + subtests in `-json`. Conformance: `Tests  107 passed (107)` against Node and against Go.
- **Trade-offs / open questions:** this ran on macOS arm64. The CI runner is linux-x64; only dbmate was run there (next entry).
  The first real GitHub Actions run is pending a push by the author.

### M7 – D3: dbmate's npm binary works on linux-x64

- **Expected behavior:** `npm ci` from the committed lockfile installs a dbmate binary for the CI runner's platform, and it applies,
  rolls back and re-applies `db/migrations` on PostgreSQL 16.
- **Evidence:** `docker run --platform linux/amd64 node:26-bookworm-slim` (`uname -m: x86_64`) on a private network with
  `postgres:16-alpine`: `ls node_modules/@dbmate` → `linux-x64`; `dbmate version 2.38.2`; `Applied: 20261205200623_create_appointments.sql`;
  `Applied: 1 · Pending: 0`; `Rolled back: …`; `Applied: …`; `pg_indexes` → `CREATE UNIQUE INDEX unique_active_appointment … WHERE
  ((status)::text = 'scheduled'::text)`. ADR-0007's status now reads "dbmate accepted"; the tiny-runner fallback was never needed.

---

## M8 – k6 performance exercise (FR10)

The measured results and their analysis are in [performance.md](performance.md). This section records how the
measuring code was built and the one production defect the measurements found. Raw outputs: the session
scratchpad `tdd/m8/001-121` (outside the repository) and `perf/results/` (git-ignored except `summary.md`).

### M8 – Workload helpers (`perf/lib/workload.js`, `node --test perf/lib/`)

- **Expected behavior:** distinct-slots iterations book consecutive 15-minute slots; warm-up and measured runs use
  disjoint windows; an index outside a phase's 1 000 000-slot window, or an unknown phase, throws `RangeError`; tenants
  alternate (two tenants, each with its own token, doctor and patient); conflict-heavy iterations fall on
  `CONFLICT_KEYS` keys across both tenants, on the grid, with different slots per phase; `classifyCreate` → `created`
  only for 201, `expected_conflict` only for `409 SLOT_UNAVAILABLE` in a workload that expects conflicts, else
  `unexpected`; `classifyCancel` → `cancelled` only for 200.
- **RED** (one test at a time, each after a stub that compiles):
  - `node --test perf/lib/` → first a pre-RED (module missing, `✖ perf/lib/workload.test.js 'test failed'`), then
    `actual: 0, expected: 900000` (stub returned one fixed slot).
  - phase windows: `2068-07-08T15:45:00.000Z must be before 2040-01-01T00:00:00.000Z` (one shared base).
  - window guard: `Missing expected exception (RangeError).`
  - tenants: pre-RED `does not provide an export named 'tenantFor'`, then `Expected "actual" to be strictly unequal to: ''`.
  - conflict keys: `CONFLICT_KEYS=0 should be a small set`. The second conflict test (*warm-up and measured runs contend
    for different slots*) **passed vacuously** against the stub (`CONFLICT_KEYS = 0` → empty array → `every` is true);
    its real RED is the mutation row "`conflictTarget` ignores the phase".
  - `classifyCreate`: `actual: 'created', expected: 'expected_conflict'`; `classifyCancel`: `AssertionError … status 0`.
- **GREEN:** `ℹ tests 8 · ℹ pass 8 · ℹ fail 0` after each step's minimum code.
- **Measured-driven change:** the first smoke run (8 VUs, 8 keys) produced 39 conflicts for 11 086 creates on Node: the
  round-robin key choice gave each VU its own key. `CONFLICT_KEYS` went from 8 to 4, so 32 VUs put ~8 on each slot; the
  final runs saw 251 825 (Node) and 178 612 (Go) expected 409s.
- **Trade-offs:** the k6 side (`perf/lib/k6-common.js`, the two scripts) has no unit tests of its own: it imports the
  tested rules and is exercised by real runs and by the two k6 mutation rows (repeated slots → exit 99; cross-tenant
  cancel → exit 99).

### M8 – Results summarizer (`perf/lib/summary.js`)

- **Expected behavior:** `parseRunEnv` reads `key=value` lines with numbers as numbers; `summaryRow` takes RPS,
  p50/p95/p99 and outcome counts from the measured k6 summary and CPU cores from the run's CPU seconds ÷ k6 wall time;
  `integrityProblems` compares k6's counts with PostgreSQL's rows (distinct: scheduled rows = all bookings; conflict:
  cancelled rows = all cancellations, nothing left scheduled) and flags unexpected errors, a non-zero k6 exit and server
  error lines; `sampleStats` gives mean/max DB CPU and peak connections/lock waits (nulls with no samples);
  `topWaitEvents` sums wait events over samples; `renderMarkdown` renders the four tables.
- **RED:** pre-RED `ERR_MODULE_NOT_FOUND … summary.js`; then `actual: {}` / `actual: undefined` (parse + row),
  three failing `integrityProblems` tests against a stub returning `[]`, two failing `sampleStats` tests, the render
  test against `''`, and the render + `topWaitEvents` tests when sessions and wait events were added.
- **GREEN:** `ℹ tests 17 · ℹ pass 17 · ℹ fail 0` (`cd perf && npm test`, also a CI step now).
- **Trade-offs:** `perf/summarize.js` (file reading) and `perf/run.sh` (containers, processes, sampling) are verified by
  running them, not by unit tests; `shellcheck perf/run.sh` is clean.

### M8 – Defect found by the conflict-heavy run: Node discarded a pooled connection on every expected 409

- **Observed (before the fix):** `perf/run.sh all all` (21:50Z) → `ERROR: node × conflict-heavy warm-up: k6 exited 99`;
  k6 console `unexpected create response: status=500 … INTERNAL_ERROR`; server log `connect EADDRNOTAVAIL 127.0.0.1:32778`
  (787 error lines); `netstat` → `16241 127.0.0.1.* -> 127.0.0.1.32778` in `TIME_WAIT`. pg-pool 3.14.0 `pool.query()` calls
  `client.release(err)`, and `_release` removes a client released with an error (`if (err || this.ending || …) … this._remove(client`).
- **Expected behavior:** an error the server reports with severity `ERROR` (the session stays usable) returns the client to
  the pool; `FATAL` errors and network failures still discard it.
- **RED** (integration, `tests/integration/pool-connection-reuse.test.ts`, pool `max: 1`): pre-RED `TypeError:
  reusingPoolQueries is not a function`; with a stub that returns the plain pool: `AssertionError: expected 300 to be 299`
  (the backend pid changed after one `SlotUnavailableError`). The right failure: the connection was replaced.
- **GREEN:** `reusingPoolQueries(pool)` in `src/infrastructure/postgres-pool.ts` (checkout, query, `release()` or
  `release(err)` by `DatabaseError` + `severity === 'ERROR'`); `Queryable` narrowed to the one `query(text, values)` call the
  repository makes, which `pg.Pool`, `pg.PoolClient` and the wrapper all satisfy → `Tests  1 passed (1)`.
- **Characterization:** *a FATAL error (`pg_terminate_backend(pg_backend_pid())`, `57P01`) still discards the client, and the
  pool recovers* passed first run; its RED comes from two mutation rows (always keep; keep on any `DatabaseError`).
- **E2E RED** (`tests/e2e/connection-reuse.test.ts`): the first version compared `backend_start` with a timestamp and
  **passed against the unfixed server** — wrong test: the discarded connection is not replaced until the next request, so
  nothing new was visible. Rewritten to compare the other backends' pids before and after 20 sequential 409s:
  `AssertionError: expected [] to deeply equal [ 407 ]` (the server's connection was gone). Wiring
  `reusingPoolQueries(pool)` in `src/http/server.ts` → `Tests  1 passed (1)`.
- **After the fix:** Node gate `typecheck`/`lint` exit 0, `Tests  171 passed (171)` unit, `38 passed (38)` integration,
  `27 passed (27)` E2E; conformance `107 passed (107)` on Node and on Go; `test:coverage:all` `Tests  236 passed (236)`,
  Statements 91.02% (294/323). Every final perf run opened exactly 10 database sessions.
- **Trade-offs:** the wrapper checks out a client per query, which `pool.query()` also did. Go never had the problem (pgx
  keeps the connection after a `PgError`; 10 sessions per run).

### M8 gate

- **Commands:** `perf/run.sh all all` (2026-12-05 22:01:43Z – 22:04:42Z) → every k6 run `✓ 'count==0' count=0`, script
  `run_exit=0`; `node perf/summarize.js` → `sum_exit=0`, every row `Integrity OK`, `Unexpected errors 0`, `DB sessions
  opened 10`. Diagnostic `RESULTS_TAG=diag-async-commit POSTGRES_ARGS="-c synchronous_commit=off" perf/run.sh all
  distinct-slots` → `run_exit=0`. `cd perf && npm test` → `ℹ pass 17`. `actionlint` exit 0 (CI gained the perf-helper step).
- **Result tables:** [performance.md §4](performance.md#4-results-final-run-2026-12-05-220143z--220442z).

## Review fixes (2026-12-05, after M8)

An external review reproduced one HIGH defect and listed contract gaps. Every entry gives its command; `node` commands run
in `node/`, `go` commands in `go/`, conformance commands in `conformance/`.

### Contract §4.4 – the cancel body is ignored whatever its size (HIGH, Node)

- **Expected behavior:** `POST /appointments/:id/cancel` with a body over 1 MiB still cancels (`200`); the 1 MiB limit and
  `MALFORMED_REQUEST` belong to `POST /appointments` only (§5). Before: Node answered `400 MALFORMED_REQUEST` and did not
  cancel, because `bodyLimit` and the catch-all string parser applied to every route; Go never reads the cancel body.
- **RED**
  - Command: `npx vitest run --project unit tests/unit/http/appointments-api.test.ts`
  - Observed failure: `× with a text/plain body over 1 MiB → 200 cancelled`, `× with a JSON body over 1 MiB → 200 cancelled`,
    `AssertionError: expected 400 to be 200 // Object.is equality`, `Tests  2 failed | 16 passed (18)`.
  - Why this is the right failure: the body was read and rejected by size before the handler, exactly the reported defect.
- **GREEN**
  - Minimum implementation: the cancel route moves into a child Fastify context (it keeps the authentication `onRequest`
    hook) whose only content-type parser, `registerBodyDiscarder` in `src/http/request-body.ts`, resumes the raw stream and
    hands the handler `undefined`. A stream parser is not subject to `bodyLimit` (Fastify applies it in `rawBody`, i.e. only
    to `parseAs` parsers), and nothing is buffered.
  - Command + result: `npx vitest run --project unit tests/unit/http` → `Test Files  9 passed (9)`, `Tests  116 passed (116)`.
- **Go twin (characterization):** `go test ./internal/httpapi -run 'TestCancel_IgnoresItsRequestBody' -v` →
  `--- PASS: TestCancel_IgnoresItsRequestBody/plain_text_over_1_MiB (0.00s)`.
- **Conformance:** `cancel ignores its body (plain text over 1 MiB)` and `(JSON over 1 MiB)` in
  `tests/cancel-and-notifications.test.ts`; written after the Node fix, so its RED comes from the mutation row that puts
  `HEAD`'s `appointment-routes.ts` back (`expected { status: 400, …(1) } to deeply equal { status: 200, …(1) }`).
- **REFACTOR:** none, the change is two small functions.
- **Trade-offs:** a client that aborts while sending an ignored body cannot affect the response, so the discarder swallows
  that stream's `error` event (commented in the code).

### Contract gaps closed in conformance: first runs of the new cases

- Command: `TARGET=node npx vitest run tests/process.test.ts tests/cancel-and-notifications.test.ts tests/error-catalogue.test.ts tests/endpoints.test.ts`
  → `Tests  4 failed | 106 passed (110)`: `× scheduled_at "9999-12-31T23:30:00-23:45" → 400 VALIDATION_FAILED`
  (`AssertionError: expected { status: 201, …(1) } to deeply equal { status: 400, …(1) }`); `× refuses to start on an invalid
  DATABASE_URL …` twice (`30008ms` / `30003ms`: Node **listened** and the test timed out); and `× on SIGINT stops accepting
  connections but finishes an in-flight request` with `expected 'HTTP/1.1 409 Conflict…' to match /^HTTP\/1\.1 201 /` — a
  **wrong test**: the SIGTERM and SIGINT cases booked the same slot and this file does not truncate; fixed with one slot per
  case. The refusal test now SIGKILLs a server that wrongly keeps running after 10 s (two leaked Node servers from this run
  were stopped by hand).
- Command: same files with `TARGET=go` → `Tests  3 failed | 107 passed (110)`: the same timestamp case, and both DATABASE_URL
  cases with `AssertionError: expected [ '' ] to deeply equal [ StringContaining "DATABASE_URL" ]` (Go exited 1 but wrote a
  JSON `server failed` line on stdout, not the configuration line on stderr).
- The in-flight shutdown cases (`on SIGTERM|SIGINT stops accepting connections but finishes an in-flight request (201),
  then exits 0`) passed on both servers once the slot bug was fixed: characterization, killed by the Go `Close()` mutation
  row. The test sends the headers and half of a `POST /appointments` body over a raw socket, waits 300 ms (no HTTP event
  marks "headers read"), signals, waits until a new connection is refused, then sends the rest and expects `201`, exit 0 and
  `server stopped`.

### Contract §2 timestamp rule 5 (new) – the UTC instant must have a four-digit year

- **Expected behavior:** an input whose UTC instant falls outside the years 0000–9999 is `VALIDATION_FAILED`, so the output
  format `YYYY-MM-DDTHH:mm:ss.sssZ` always holds. `9999-12-31T23:45:00Z` (and `…22:45:00-01:00`) is the last valid slot.
- **RED (Node)**
  - Command: `npx vitest run --project unit tests/unit/http/rfc3339.test.ts`
  - Observed failure: `AssertionError: expected +010000-01-01T23:15:00.000Z to be null`, `expected +010000-01-01T00:00:59.999Z
    to be null`, `expected -000001-12-31T23:59:00.000Z to be null`, `Tests  3 failed | 15 passed (18)`.
  - Why this is the right failure: the parser returned instants whose ISO form has an expanded year.
- **GREEN (Node):** `hasFourDigitUtcYear` after the offset is applied (`MIN_UTC_YEAR = 0`, `MAX_UTC_YEAR = 9999`) →
  `npx vitest run --project unit tests/unit/http` → `Tests  123 passed (123)`.
- **RED (Go)**
  - Command: `go test ./internal/httpapi -run 'TestParseRFC3339'`
  - Observed failure: `ParseRFC3339("9999-12-31T23:30:00-23:45") = 10000-01-01 23:15:00 +0000 UTC, want rejected` (and the
    `-00:01` and `0000-…+00:01` cases: `-0001-12-31 23:59:00 +0000 UTC`).
- **GREEN (Go):** the same bound on `instant.UTC().Year()` → `go test ./internal/httpapi` → `ok … 0.291s`.
- **Conformance:** the year-10000 input joined `MALFORMED_TIMESTAMPS`; `9999-12-31T23:45:00Z` and
  `9999-12-31T22:45:00-01:00` joined the normalization cases (echoed as `9999-12-31T23:45:00.000Z`).
- **REFACTOR:** none.

### Contract §1.1 – a DATABASE_URL the driver cannot parse is a configuration error

- **Expected behavior:** besides the scheme, the URL must parse as a URL, a given port must be 1–65535 and a given `sslmode`
  must appear once with a libpq value; otherwise one stderr line naming DATABASE_URL (never its value), exit 1, no listen.
- **RED (Node)**
  - Command: `npx vitest run --project unit tests/unit/http/config.test.ts`
  - Observed failure: `Error: expected loadConfig to throw a ConfigError` (5 new invalid URLs + the no-echo test),
    `Tests  6 failed | 31 passed (37)`.
- **GREEN (Node):** `new URL()` (its error message would quote the URL, so it is replaced), port check, `sslmode` set →
  `Tests  37 passed (37)`. A second RED found while writing Go: `?sslmode=disable&sslmode=bogus` was accepted by Node
  (`searchParams.get` reads the first value) but not by Go → `Tests  1 failed | 37 passed (38)`; `getAll` + exactly one →
  `Tests  38 passed (38)`.
- **RED (Go)**
  - Command: `go test ./internal/httpapi -run TestLoadConfig`
  - Observed failure: `LoadConfig(map[APP_ENV:production DATABASE_URL:postgres://user:s3cret@db:notaport/appointments PORT:8080])
    error = <nil>, want a *ConfigError naming DATABASE_URL` (same for port 0, 65536, `sslmode=bogus`, `sslmode=`), and
    `LoadConfig() error = <nil>, want an error without the password`.
- **GREEN (Go):** `net/url` parse, `hasValidDatabasePort`, `hasValidSSLMode` in `internal/httpapi/config.go` →
  `go test ./internal/httpapi` → `ok`. The duplicate-`sslmode` case passed in Go on its first run.
- **RED (Go, driver-only rejections)**
  - Command: `go test ./internal/server -run TestRun_RefusesToStartWhenTheDriver`
  - Observed failure: `Run() = 1, stderr "", stdout "{…\"level\":\"error\",\"msg\":\"server failed\",\"error\":\"DATABASE_URL
    could not be parsed as a PostgreSQL connection string\"}\n"` for `?connect_timeout=soon`.
  - Why this is the right failure: right exit code, wrong channel and format.
- **GREEN (Go):** the pgx parse error is now an `*httpapi.ConfigError` (`httpapi.NewConfigError`), and `server.Run` reports a
  `ConfigError` from composition the same way as one from `LoadConfig` → `go test ./internal/server -run 'TestRun_'` → `ok`.
- **Trade-offs:** query parameters other than `sslmode` stay unchecked in Node (node-postgres may ignore what pgx rejects);
  the contract now says such parameters are outside it.

### Smaller gaps

- **§2 id is v4 (conformance):** `LOWER_CASE_UUID` → `LOWER_CASE_UUID_V4` (`…-4…-[89ab]…`). Characterization: both servers
  already generate v4 (`npm run conformance:node|go` green).
- **§1 Bearer scheme case-insensitive (Node unit + E2E):** `npx vitest run --project unit tests/unit/http/authentication.test.ts`
  → `Tests  14 passed (14)` (new: `bearer`, `BEARER`, `BeArEr` → 201 for the token's tenant; an upper-cased token → 401);
  `npx vitest run --project e2e tests/e2e/appointments-workflow.test.ts` → `Tests  2 passed (2)`. Characterization; the
  unit test is killed by the `i`-flag mutation row.
- **Spec §9 barrier "A commits" checks the persisted state (Go):** `go test -tags=integration ./internal/infrastructure/postgres
  -run TestConcurrency_BarrierCoordinatedCreates -v` → `--- PASS: …/A_commits:_B_gets_ErrSlotUnavailable`, `--- PASS:
  …/A_rolls_back:_B's_insert_succeeds`. Both cases now assert exactly one row in the table, the winner's, `scheduled`.
- **BR9 stays unit-level** in both stacks: conformance cannot inject a failing notifier, and the contract's primary level for
  BR9 is "Unit (mock)". Not changed.
- **Intermittent Go failure seen during the gate:** one of five full `go test -count=1 -tags=integration ./...` runs failed
  `TestE2E_Run_ServesUntilItsContextEndsThenStopsGracefully` with `no "confirmation requested (email stand-in: logged, not
  sent)" log line within 10s` (only `server listening` in the output); the other four runs and three isolated runs passed.
  The cause is **not known**: the test checked the POST's error only after waiting 10 s for the log line, which hid it. The
  test now checks the request first and prints the server output, so a recurrence reports its cause.

### Review-fixes gate

All run in one pass after the last code change, every command exit 0:

- Node (`node/`): `npm run typecheck`, `npm run lint` exit 0; `npm run test:unit` → `Test Files  16 passed (16)` ·
  `Tests  199 passed (199)`; `npm run test:coverage` → `Statements   : 100% ( 52/52 )`; `npm run test:integration` →
  `Tests  38 passed (38)`; `npm run test:e2e` → `Tests  28 passed (28)`; `npm run test:coverage:all -- --coverage.reporter=text-summary
  --coverage.reporter=lcov` → `Tests  265 passed (265)`, `Statements   : 91.66% ( 319/348 )`, `Branches     : 92.25% ( 143/155 )`.
  `cd perf && npm test` → `ℹ pass 17`, `ℹ fail 0`.
- Go (`go/`): `go vet ./...`, `go vet -tags=integration ./...` exit 0; `golangci-lint run` → `0 issues.`; `go test -count=1 ./...`
  → 8 packages `ok`; `go test -count=1 -tags=integration -json ./...` → 308 tests + subtests `pass`, 0 `fail`, 8 packages
  `pass`; `go test -race -count=1 -tags=integration ./...` → 8 packages `ok`, no `DATA RACE`. Coverage:
  `go test -count=1 -tags=integration -coverpkg=./internal/... -coverprofile=… ./...` → `total: (statements) 93.1%`.
- Conformance (`conformance/`): `npm run typecheck` exit 0; `npm run conformance:node` → `Test Files  7 passed (7)` ·
  `Tests  116 passed (116)`; `npm run conformance:go` → `Test Files  7 passed (7)` · `Tests  116 passed (116)` (107 before:
  +2 cancel bodies over 1 MiB, +2 DATABASE_URL refusals, +1 year-10000 timestamp, +2 year-9999 normalizations, +2 in-flight
  shutdowns).
- Not done: a GitHub Actions run (spec §12 DoD). It needs a push, which agents may not do; README and roadmap say so.
