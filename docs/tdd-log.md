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

A RED is only valid if the test fails **for the reason it is meant to detect** (assertion failure
on the behavior), not because of a typo, missing import, or compile error. A compile error is a
"pre-RED"; fix the scaffolding, then observe the real RED.

## Mutation checks

| Date | Mutation | Test(s) that failed | Restored |
|---|---|---|---|
| 2026-12-05 | Node domain: swap the future check and the slot-grid check in `Appointment.schedule` | `validation order: a past and misaligned scheduled_at reports the future rule first` (`Tests  1 failed \| 11 passed (12)`) | Yes, `Tests  12 passed (12)` |
| 2026-12-05 | Node domain: `scheduledAt <= now` → `scheduledAt < now` | `BR2: rejects a scheduled_at equal to the clock's now` (`Tests  1 failed \| 11 passed (12)`) | Yes, `Tests  12 passed (12)` |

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
