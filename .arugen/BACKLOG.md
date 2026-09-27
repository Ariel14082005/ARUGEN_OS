# ARUGEN OS — SPRINT BACKLOG

Recorded, not actively worked. Items are NOT to be started during an active
P0/P1 fix (scope freeze).

## B1 — Intermittent `security.test.js` integration failure
- priority: P1
- reason: one full integration run failed in this suite; passes in isolation
  (37 pass / 1 skip) and in a later full run. Non-deterministic = CI cannot be
  trusted. Suspected shared-state coupling: all 14 suites share ONE ephemeral
  server, so login rate-limiter budget, `security.log` contents, retained
  sessions and file-manager temp dirs persist across suites in order.
- dependency: none
- risk of fixing: LOW if the assertion is simply made deterministic; HIGH if
  "fixed" by skipping, relaxing, or masking. Forbidden.
- estimated effort: 30-60 min
- status: OPEN — root cause not yet established (see SPRINT_STATE.md)

## B2 — Observe GitHub Actions results
- priority: P1
- reason: `gh` CLI absent, unauthenticated API 404; CI status is UNVERIFIED and
  the DONE definition requires an observed CI result.
- dependency: credentials or `gh` installation on the host — not available
- risk: none to code; blocks only the "CI result observed" gate
- estimated effort: 10 min once tooling exists
- status: DEFERRED — TOOLING UNAVAILABLE

## B3 — `ARUGEN_TEST_DATA_DIR` helper
- priority: P3
- reason: several unit tests hand-roll the same 5-line temp-dir env block.
  A shared `test/helpers/temp-env.js` would remove duplication.
- dependency: B1 first (avoid touching the same tests mid-investigation)
- risk: LOW, but zero user-visible value; cosmetic refactor
- estimated effort: 20 min
- status: DEFERRED — not justified until the flake is resolved; scope freeze

## B4 — PWA manifest screenshots
- priority: P4
- reason: manifest references screenshots that cannot be produced here
- dependency: a real browser / device capture
- risk: fabricating or AI-generating screenshots would be a false visual claim
- estimated effort: unknown without a browser
- status: DEFERRED — BROWSER UNAVAILABLE

## B5 — `/api/system` stale-data signalling
- priority: P2
- reason: single-flight and TTL exist, but the API does not tell the client
  whether a payload is fresh or served from a stale cache entry. Explicit
  stale-data behaviour is a release-gate item under section 41.
- dependency: none
- risk: LOW; additive response field only
- estimated effort: 45-60 min
- status: OPEN — next P2 after B1

## B6 — Backup/restore secrets-in-archive review
- priority: P1
- reason: backup archives may include `.env` / users.json. Needs an explicit
  decision plus a test that restore never writes outside the target and that
  credentials in archives are handled deliberately.
- dependency: none
- risk: MEDIUM — touching restore paths on a live STB; must stay in temp dirs
- estimated effort: 60-90 min
- status: OPEN — candidate after B1
