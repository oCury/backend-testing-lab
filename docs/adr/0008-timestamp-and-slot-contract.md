# ADR-0008: Timestamps are UTC, millisecond-precise, and aligned to a slot grid

- **Status:** Accepted. UTC + ms precision + output format: Accepted. The 15-minute slot grid (D1) was adopted as the default on
  2026-12-05 for the autonomous build and is enforced in both stacks (`400 SCHEDULED_AT_NOT_ALIGNED`); the author may revert it.
- **Date:** 2026-12-05

## Context

1. The spec assumes "predefined, non-overlapping time slots", but nothing enforces that a
   `scheduled_at` is actually a slot. The unique index compares exact instants, so
   `14:00:00.000Z` and `14:00:00.001Z` are different keys: a doctor could be double-booked one
   millisecond apart, and the core invariant would hold only on paper.
2. Precision differs per layer: JavaScript `Date` = milliseconds, PostgreSQL `TIMESTAMPTZ` =
   microseconds, Go `time.Time` = nanoseconds. Without a rule, the Go server could store and echo
   values the Node server cannot represent.
3. Output formatting differs by default: `Date.prototype.toISOString()` always prints `.sssZ`;
   Go's `time.RFC3339` prints no fractional seconds.
4. The spec asks to "accept the first valid future time at the supported precision", which only
   makes sense once the precision is defined.

## Decision

- **Input:** RFC 3339 with an explicit offset (`Z` or `±hh:mm`); normalized to UTC. At most 3
  fractional digits, otherwise `400 VALIDATION_FAILED`.
- **Future rule:** strictly greater than the injected clock's `now` (BR2), compared at ms precision.
- **[Proposed] Slot grid:** `scheduled_at` must have minutes ∈ {0, 15, 30, 45} and zero seconds and
  milliseconds, otherwise `400 SCHEDULED_AT_NOT_ALIGNED`. The grid size is a named constant
  (`SLOT_MINUTES = 15`), not a magic number.
- **Output:** always `YYYY-MM-DDTHH:mm:ss.sssZ` in UTC, in both implementations. To keep that true,
  the UTC instant must fall in the years 0000–9999 (added after review, 2026-12-05): an offset can push
  an accepted `9999-12-31` input into year 10000, which JavaScript printed as `+010000-…` and Go as
  `10000-…`. Such input is `400 VALIDATION_FAILED` (behavioral-contract §2, timestamp rule 5).
- **Clock:** the application clock (injected) decides "now", never the database's `now()`, so the
  rule is unit-testable and identical in both stacks.

With the grid, "the first valid future time" is the next slot boundary: with `now =
13:59:59.999Z`, `14:00Z` is accepted; with `now = 14:00:00.000Z`, `14:00Z` is rejected.

## Alternatives considered

| Option | Verdict |
|---|---|
| Accept any instant (spec as written) | Makes the double-booking invariant bypassable by shifting a millisecond. |
| Silently round/truncate to the grid | The server would store a time the client didn't ask for. Rejecting is explicit and testable. |
| Use DB `now()` for the future check | Not injectable; boundary tests become flaky; clock source differs from the app's. |
| Model slots as a `slots` table with IDs | The right move when slot templates vary per doctor. Overkill for a fixed grid. |

## Consequences

- Sub-second values never reach storage, so ms vs µs vs ns differences disappear.
- If the grid is rejected at review, the contract keeps ms precision and the boundary test becomes
  `now` rejected / `now + 1 ms` accepted; the millisecond double-booking gap is then documented as a
  known limitation.

## Interview answer (30 s)

"The unique index compares exact instants, so 'predefined slots' only means something if the API
enforces them. Otherwise two bookings a millisecond apart are both valid. I enforce a 15-minute grid
and reject misaligned times instead of silently rounding. Building it in two languages also exposed
precision differences, ms in JavaScript, µs in PostgreSQL, ns in Go, so the contract pins the
format to milliseconds in UTC."
