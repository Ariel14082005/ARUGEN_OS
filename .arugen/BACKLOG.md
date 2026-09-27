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
- status: DONE in 32b8133. All three cached dashboard endpoints
  (/api/system, /api/services, /api/system/network) now return an additive
  `_meta` with cached/coalesced/stale/age_ms/ttl_ms. A failed fresh
  computation falls back to the last good payload marked stale instead of
  returning 500, with the failure still logged. The stale path is
  review-verified only: no safe fault injection exists to test it.
- follow-up: the dashboard UI still does not surface `_meta`, so a user
  cannot see staleness. Deliberately not done blind, because browser
  verification is unavailable this cycle.

## B6 — Backup/restore secrets-in-archive review
- priority: P1
- reason: backup archives may include `.env` / users.json. Needs an explicit
  decision plus a test that restore never writes outside the target and that
  credentials in archives are handled deliberately.
- dependency: none
- risk: MEDIUM — touching restore paths on a live STB; must stay in temp dirs
- estimated effort: 60-90 min
- status: DONE in 9a7d5a0. Archive mode forced to 0600 (archives hold ADMIN_HASH,
  PIHOLE_PASSWORD, bcrypt hashes; production copies were 0644 and were
  tightened). apps/ restore made atomic (swapDir) after rm-then-copy was found
  to delete the live manifest tree before the replacement was in place. Type
  guard added after a file entry named `apps` was shown to replace the whole
  tree with one file. Documented per-target atomicity honestly.
  Evidence: 9/9 restore-hardening x3, unit 102, integration 14/14.

## B7 — Restore of `app_data/pihole/*` is a merge, not a replace
- priority: P2
- reason: `restoreBackup` commits Pi-hole dirs with `fs.cpSync(src, dst,
  {recursive:true})`, which overwrites matching files but never removes extra
  ones and is not atomic. A mid-commit failure can leave Pi-hole config
  partially updated. Now documented in the code rather than mislabelled as
  fail-safe; an actual fix means staging to a sibling dir and swapping like
  swapDir, which is only safe once Pi-hole is quiesced.
- dependency: Pi-hole container stopped or a documented hot-reload window
- risk: MEDIUM — Pi-hole is live DNS; do not touch without a maintenance window
- estimated effort: 45-60 min
- status: OPEN — needs a maintenance window, so deliberately not done live

## B8 — Update Manager: apply/rollback themselves remain untested end to end
- priority: P1
- reason: the verification gate is now covered, but `apply()` and
  `rollback()` have never been executed in a test. They run `git pull`,
  `npm ci`, `git reset --hard` and write state, so a bug there is expensive.
  A safe test needs a throwaway git clone with its own origin, not the real
  repository.
- dependency: build a fixture repo (bare origin + clone) under tmp
- risk: LOW if done only against a fixture; never point it at the real repo
- estimated effort: 60-90 min
- status: DONE — closed in test/update-apply.test.js (9/9)
- closed: the fixture is a throwaway git repository (bare origin seeded with
  `git init --bare -b main` + a clone per test) with the REAL `services/*.js`
  copied into it, so `__dirname/..` resolves to the fixture and the shipped
  updater is the code under test. `installDeps: false` on apply; backup and
  data paths redirected under `os.tmpdir()` via `ARUGEN_*`; git identity passed
  per-command with `-c` and `GIT_CONFIG_GLOBAL=/dev/null`, so no global git
  config is read or written. The real repository is asserted unchanged
  (HEAD, tracked diff, stash list) before and after.
- found and fixed a real bug while writing it: `git stash push` does not save
  untracked files and still exits 0, so `stashed` was set true even when
  nothing was stashed. The later `stash pop` then failed and the update
  reported a FALSE "konflik" warning. `apply()` now compares `git stash list`
  before/after and only sets `stashed` when an entry really appeared.
- evidence: update-apply 9/9; `npm run test:unit` 115 pass 0 fail (15 files);
  `npm run test:integration` 15/15; 0 leftover `/tmp/arugen-b8-*`; no orphan
  processes; production `/api/health` 200, PID 1639 untouched.
