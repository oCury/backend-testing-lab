# Behavioral Contract

> The single source of truth that **both** the Node.js and the Go implementation must satisfy.
> If a behavior is not written here, it is not part of the contract and must not be asserted by
> the shared conformance tests. If the two implementations disagree on something written here,
> that is a bug in one of them, not a matter of taste.

Status legend: **[P]** = proposed by Claude and adopted as the default on 2026-12-05 for the autonomous build (decisions D1–D3 in [roadmap.md](roadmap.md)); revisit if the author disagrees.

## 1. Tenant context

- Every request is executed on behalf of exactly one tenant.
- The tenant is resolved by a **trusted authentication adapter**, never from a free-form client header.
- In test mode (`APP_ENV=test`) the adapter maps opaque bearer tokens to tenant IDs from a static,
  injected table: `Authorization: Bearer <test-token>`. The header must match `^Bearer (\S+)$` with
  the scheme compared case-insensitively: exactly one space, a token without whitespace, nothing after it.
- No token, unknown token, or malformed header → `401 UNAUTHENTICATED`. Authentication is checked on
  every endpoint before anything else, including before the body is parsed.
- The test adapter and the fixed clock are only available when `APP_ENV=test`; with any other value
  the server refuses to start if they are configured.

### 1.1 Server configuration (environment variables, identical for the Node and Go servers)

| Variable | Required | Meaning |
|---|---|---|
| `APP_ENV` | yes | `test` enables the two test-only settings below. Any other non-empty value (e.g. `production`) is a normal run. |
| `PORT` | no (default `3000`) | TCP port, integer `0`–`65535`; `0` picks a free ephemeral port (E2E). The server listens on `0.0.0.0`. |
| `DATABASE_URL` | yes | `postgres://` or `postgresql://` URL that parses as a URL, with a numeric port `1`–`65535` when one is given and, when given, exactly one `sslmode` among libpq's `disable`, `allow`, `prefer`, `require`, `verify-ca`, `verify-full`. Checked at start-up (the pools connect lazily). Add `?sslmode=disable` for a local container (dbmate's driver defaults to TLS). Other query parameters are passed to the driver; one the Go driver (pgx) rejects is also reported as this configuration error, while node-postgres may ignore it: such parameters are outside the contract. |
| `FIXED_NOW` | test mode only | RFC 3339 instant with an offset (e.g. `2030-01-15T13:00:00Z`): the clock always returns it. Unset in test mode → system clock. |
| `TEST_AUTH_TOKENS` | test mode only | JSON object `{"<token>": "<tenant uuid>", …}`. Tokens are non-empty, without whitespace. Unset → no token is valid (every request is 401). |

Startup rules:
- `FIXED_NOW` or `TEST_AUTH_TOKENS` **present** (even empty) while `APP_ENV` is not exactly `test` → the
  process prints one line naming the variable on stderr and exits with code `1` without listening.
- Any invalid value → the same, naming the variable. Error text never echoes `DATABASE_URL` (it may hold a password).
- Outside test mode no other authentication adapter exists yet, so every request is `401` (fail closed, ADR-0003).
- `SIGTERM` / `SIGINT`: stop accepting connections, finish in-flight requests, close the pool, exit `0`.
  (Conformance holds a `POST /appointments` open mid-body across the signal: new connections are refused,
  the in-flight request still gets its `201`, then the process exits `0`.)
- Logs are JSON lines on stdout with at least `level` (lower case: `info`, `error`) and `msg`. Lines the
  conformance suite reads, identical on both servers:
  - `{"msg": "server listening", "port": <the real port>, …}` once listening (with `PORT=0`, the ephemeral port);
    `{"msg": "server stopped", …}` after a graceful shutdown.
  - The email stand-in (nothing is sent): `{"level": "info", "msg": "confirmation requested (email stand-in: logged, not sent)",
    "notification": "confirmation", "appointmentId": …, "tenantId": …, "doctorId": …, "patientId": …, "scheduledAt": …}`, and
    the same with `cancellation_notice`. Exactly one line per notification request.
  - An unexpected error: `{"level": "error", "msg": "unexpected error while handling a request", "method": …, "url": …, "error": …}`.
- Migrations are **not** run by the server: `npm run db:migrate` (dbmate, `db/migrations`) runs them separately.

## 2. Data representation

| Field | Type | Rules |
|---|---|---|
| `id` | UUID string | Server-generated (v4). Lowercase canonical form in responses. |
| `doctor_id` | UUID string | Required on create. Membership in the tenant is **not** validated in the MVP. |
| `patient_id` | UUID string | Required on create. Membership in the tenant is **not** validated in the MVP. |

A "UUID" on input (body fields and path `:id`) is exactly 36 characters: 8-4-4-4-12 hexadecimal digits,
any case, any version (`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`).
Braces, `urn:uuid:` prefixes and unhyphenated forms are rejected. Accepted UUIDs are normalized to
lowercase, so a response echoes the lowercase form.
| `scheduled_at` | RFC 3339 string | Input: must include an explicit offset (`Z` or `±hh:mm`); normalized to UTC. Output: always `YYYY-MM-DDTHH:mm:ss.sssZ`. |
| `status` | enum | `scheduled` \| `cancelled` \| `completed` |

`tenant_id` is **never** returned in responses and **never** accepted in request bodies. It comes
only from the tenant context.

JSON field names are `snake_case`. Unknown fields in request bodies are rejected.

### Timestamp rules

1. Must be **strictly later** than the injected clock's `now` (BR2). Equal to `now` is rejected.
2. **[P]** Must be aligned to the slot grid: minutes ∈ {00, 15, 30, 45}, seconds = 0, milliseconds = 0.
3. Input with more than 3 fractional-second digits is rejected (the contract precision is ms).
4. Accepted input format: `YYYY-MM-DDTHH:mm:ss[.f{1,3}](Z|±hh:mm)`, with an uppercase `T` and `Z`. The
   date must exist (no Feb 30), hour ≤ 23, minute and second ≤ 59 (no leap second), and the offset at
   most `±23:59`. Fraction digits are decimal fractions (`.5` = 500 ms). Anything else is
   `VALIDATION_FAILED`.
5. The instant, once normalized to UTC, must fall in the years `0000`–`9999`, so the output format's
   four-digit year always holds. `9999-12-31T23:30:00-23:45` (UTC `10000-01-01T23:15Z`) is
   `VALIDATION_FAILED`; `9999-12-31T23:45:00Z` is the last bookable slot. This is part of schema
   validation, so it is reported before the domain rules (§5 order).

## 3. Response envelope

Success:

```json
{ "success": true, "data": { ... }, "error": null }
```

Failure:

```json
{ "success": false, "data": null, "error": { "code": "SLOT_UNAVAILABLE", "message": "Human-readable text" } }
```

- `error.code` is stable and machine-readable; clients branch on it.
- `error.message` is for humans; tests must not assert its exact wording.
- Error bodies never contain SQL, stack traces, constraint names, or other tenants' data.

## 4. Endpoints

### 4.1 `POST /appointments` → `201 Created`

Request:

```json
{
  "doctor_id": "11111111-1111-4111-8111-111111111111",
  "patient_id": "22222222-2222-4222-8222-222222222222",
  "scheduled_at": "2030-01-15T14:00:00Z"
}
```

Response `data`:

```json
{
  "id": "<server-generated uuid>",
  "doctor_id": "11111111-1111-4111-8111-111111111111",
  "patient_id": "22222222-2222-4222-8222-222222222222",
  "scheduled_at": "2030-01-15T14:00:00.000Z",
  "status": "scheduled"
}
```

Side effect: exactly one confirmation request **after** the row is committed. A notification
failure does **not** change the response (still `201`); it is logged (BR9).

### 4.2 `GET /appointments/:id` → `200 OK`

Returns the appointment in the caller's tenant, any status. Another tenant's appointment →
`404 APPOINTMENT_NOT_FOUND`, byte-for-byte the same body as a nonexistent ID.

### 4.3 `GET /doctors/:id/appointments` → `200 OK`

Returns the caller tenant's **`scheduled`** appointments for that doctor, ordered by
`scheduled_at` ascending. `data` is an array (possibly empty). A doctor ID with no appointments is
not an error. Unbounded in the MVP (documented limitation).

### 4.4 `POST /appointments/:id/cancel` → `200 OK`

| Current status | Result | Notification |
|---|---|---|
| `scheduled` | `200`, `data.status = "cancelled"` | one cancellation notice **[P]** |
| `cancelled` | `200`, `data.status = "cancelled"` (idempotent) | none |
| `completed` | `409 INVALID_STATE_TRANSITION` | none |
| missing / other tenant | `404 APPOINTMENT_NOT_FOUND` | none |

Request body: none. The body is **ignored**: no body, `{}`, an empty or even invalid body, of any size
(the 1 MiB limit is `POST /appointments`'s only), are all accepted and change nothing. The server does
not parse or buffer it.

## 5. Error catalogue

| HTTP | `error.code` | When |
|---|---|---|
| 400 | `MALFORMED_REQUEST` | On `POST /appointments`: no body, an empty body, a body that is not valid JSON, a `Content-Type` whose media type is not `application/json` (parameters such as `charset` are allowed), or a body over 1 MiB (1 048 576 bytes; the catalogue has no 413). |
| 400 | `VALIDATION_FAILED` | Body is valid JSON but not an object with exactly the three fields; wrong types; malformed UUID (body or path, of any length); timestamp not in the §2 format. |
| 400 | `SCHEDULED_AT_NOT_IN_FUTURE` | `scheduled_at <= now` (BR2). |
| 400 | `SCHEDULED_AT_NOT_ALIGNED` **[P]** | Not on the slot grid. |
| 401 | `UNAUTHENTICATED` | Tenant context cannot be resolved. |
| 404 | `APPOINTMENT_NOT_FOUND` | Missing ID, or ID owned by another tenant (indistinguishable by design). |
| 409 | `SLOT_UNAVAILABLE` | Active appointment already exists for (tenant, doctor, `scheduled_at`). Only mapped from the `unique_active_appointment` constraint. |
| 409 | `INVALID_STATE_TRANSITION` | Cancelling a `completed` appointment. |
| 500 | `INTERNAL_ERROR` | Anything unexpected (database down, unknown constraint violation, bug). Details go to logs only. |

Validation order (so both implementations report the same code for inputs that are wrong in
several ways): authentication → JSON parsing → schema validation → domain rules (future, then
alignment) → persistence.

## 6. Business rules as testable statements

| Rule | Given / When / Then | Primary test level |
|---|---|---|
| BR1 | Given valid input, when created, then status is `scheduled`. | Unit |
| BR2 | Given `now = T`, when `scheduled_at = T`, then `SCHEDULED_AT_NOT_IN_FUTURE`; when `scheduled_at` = first valid instant after `T`, then created. | Unit |
| BR3 | Given an active appointment for (tenant A, doctor D, slot S), when tenant A books D at S again, then `SLOT_UNAVAILABLE`. | Integration (real constraint) |
| BR4 | Given an active appointment for (A, D, S), when tenant B books D at S, then created. | Integration |
| BR5 | Cancel `scheduled` → `cancelled`; cancel again → success, no new notification; cancel `completed` → `INVALID_STATE_TRANSITION`. | Unit + integration |
| BR6 | Given (A, D, S) cancelled, when A books D at S again, then created with a **new** ID; the cancelled row remains. | Integration |
| BR7 | Tenant B get/cancel of tenant A's appointment → same response as a random UUID. Tenant A's row is unchanged afterwards. | Integration + E2E |
| BR8 | Given the repository rejects the insert, then no confirmation is requested. | Unit (mock) |
| BR9 | Given the insert commits and the notifier throws, then the result is success (`201`) and the failure is logged. | Unit (mock) |

## 7. Concurrency guarantees

- N concurrent creates for the same (tenant, doctor, slot): exactly one `201`, the rest `409
  SLOT_UNAVAILABLE`, and exactly one `scheduled` row persists. Either request may win.
- N concurrent cancels of the same `scheduled` appointment: all return `200`, exactly one
  cancellation notice is requested.

## 8. Explicitly outside the contract

- Unknown routes and unsupported HTTP methods (frameworks differ: 404 vs 405).
- Exact `error.message` wording, response header ordering, `Content-Length`.
- Latency and throughput (measured in M8, not asserted).
- Order of appointments with equal `scheduled_at` (impossible among active ones for one doctor).
