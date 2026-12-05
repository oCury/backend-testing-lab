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

_None yet. M1 has not started._
