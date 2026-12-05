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
