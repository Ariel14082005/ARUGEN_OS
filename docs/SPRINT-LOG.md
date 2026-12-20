# Sprint Log — Release Readiness (2026-09-27)

Chronological record of this sprint, derived from `git log` (author date, UTC).
Every entry below was verified locally before commit; nothing here is a claim
about GitHub Actions, which is **UNOBSERVED** for this sprint (see Open Items).

Sprint window: `2026-09-27 07:18:33 UTC` → deadline `2026-09-29 07:18:33 UTC`
(172,800 s). Sprint start epoch `1790493513`, deadline epoch `1790666313`.

## Phase 1 — PWA, mobile, performance

| UTC | Commit | Change |
|---|---|---|
| 07:22 | `0c22bf0` | Pre-cache store/users icons + `sw.js` consistency test |
| 07:24 | `2ab4c0c` | Adaptive orientation (removed forced portrait) so the installed dashboard matches the responsive layout |
| 07:29 | `a78e327` | Changelog entry for the above |
| 07:32 | `1de24a6` | Honour `?page=` on login for manifest shortcuts (RBAC-gated) |
| 07:33 | `d132a78` | Changelog entry for the `?page=` deep link |
| 07:39 | `63e8326` | 5 s cache for `/api/services` and `/api/system` network data (cuts the Pi-hole health probe and `si.networkStats` per dashboard poll) |
| 07:39 | `dc304ba` | Changelog entry for the caches |
| 07:41 | `911ff39` | Roadmap: Batch 1/2 done; notes the `server.js` cache needs a restart to apply |

## Phase 2 — Security and RBAC sweep

| UTC | Commit | Change |
|---|---|---|
| 08:05 | `0a72c22` | **Removed the offline mutation scaffold from the service worker** — a cached app must never replay writes |
| 08:43 | `b83c92d` | Closed the IPv6 self-lockout gap in the firewall guard + test suite |
| 08:59 | `eea2177` | Sanitized CR/LF and control characters in `secLog` fields (log injection) |
| 09:08 | `52615be` | Surfaces the oversized-job timeout in the audit trail via an `onTimeout` observer |
| 09:17 | `020631e` | Admin-gated network read endpoints (VLAN, interface topology) |
| 09:28 | `8044e37` | Admin-gated data read endpoints (containers, storage, apps, proxy, update) |
| 09:35 | `b6272b0` | Admin-gated `GET /api/backup` (leaked absolute `BACKUP_DIR` and the archive list) |
| 10:06 | `de075b3` | **P0: change-password now updates the canonical `users.json` hash** instead of leaving the previous password valid |
| 10:09 | `8bf4694` | Corrected the docs: the admin hash lives in canonical `users.json`, not `.env` |
| 10:18 | `db5aec7` | Single-flight `/api/services` cache-miss (coalesces the Pi-hole probe) |
| 10:33 | `69a8321` | Process-level safety net for `unhandledRejection` / `uncaughtException` |
| 10:34 | `a1c4009` | Fixed a garbled Pi-hole comment in `.env.example` |
| 10:43 | `58b23de` | Stopped leaking the absolute `RULES_FILE` path (P2 info disclosure) |
| 10:45 | `98ea366` | Marked the Diagnostics nav item `data-admin` (the server route was already admin-only) |
| 14:14 | `fcf8eab` | Admin-gated `GET /api/firewall` (P2 info disclosure), with anonymous/user/admin regression coverage |

## Phase 3 — CI and test-infrastructure reliability

| UTC | Commit | Change |
|---|---|---|
| 12:54 | `994f7d3` | **CI EACCES: `firewall load()` was not read-only.** It called `mkdirSync` outside its `try`; `test/core-ops.test.js` also used the default `/mnt/harddisk/firewall` path. Made `load()` a pure read and the test hermetic |
| 13:23 | `e22b04f` | Kill ephemeral test servers when the parent exits (P1 leak) |
| 13:24 | `0077df1` | Added `.arugen/` sprint state, decisions and backlog |
| 14:14 | `72cd7a6` | Removed timing races from `test/process-safety.test.js` |
| 14:14 | `438c512` | Orphan check no longer counts not-yet-reaped zombies as leaks |

### Why 994f7d3 was needed
The reported CI failure was reproduced directly on this host as a non-root
user: `EACCES: permission denied, mkdir '/mnt/harddisk/.../firewall'`. The fix
targets the measured condition, not a guess. Verified afterwards: `load()`
returns safe defaults without writing, while `save()` still fails loudly
because a firewall write must never be silently swallowed.

### Why e22b04f was needed
Two orphaned test servers (`ppid=1`) were found running. They were the cause of
an intermittent `security.test.js` suite failure: cold `/api/system` took
11,027–11,205 ms with them running, versus 833–1,108 ms after reaping them, and
warm cache stayed at 22–23 ms. Negative control: the new orphan test fails
against the pre-fix harness with the expected message.

## Phase 4 — Backup/restore audit (section 36, B6)

| UTC | Commit | Change |
|---|---|---|
| 14:36 | `9a7d5a0` | Archives forced to `0600`; `apps/` restore made atomic; directory-type guard; atomicity documented per target |
| 14:36 | `43e0b40` | Recorded the audit, closed B6, opened B7 |

Three findings, all measured rather than assumed:

1. **Archives were world-readable.** `tar -czf` creates the file `0666 & ~umask`,
   so under `umask 022` each backup landed as `0644` in a `0755` directory. Every
   archive contains `.env` (`ADMIN_HASH`, `PIHOLE_PASSWORD`) and `users.json`
   (bcrypt hashes). Production check: 7 archives were `-rw-r--r--` and
   `tar -tzf` shows `.env` at the archive top level. New archives are now
   `0600`; the 7 existing root-owned archives were tightened to `0600`
   (content unchanged, all still pass `gzip -t`, and the service runs as root
   so its own access is unaffected).
2. **Restoring `apps/` could destroy it.** The commit step ran
   `rmSync(apps)` then `cpSync(src, apps)`, so any failure in between left the
   live manifest tree deleted or half-copied — data loss in the operation meant
   to *recover* data. `swapDir()` now stages into a sibling directory, swaps by
   rename, and rolls the old tree back if the second rename fails.
3. **A file entry named `apps` replaced the whole tree.** `validateTarListing`
   only rejects types other than `-`/`d`, so a regular file named `apps` passes
   validation. Reproduced: `cpSync` copies it without throwing, and the result
   was `apps/` replaced by a single file with every manifest gone. `swapDir()`
   now requires a directory source and fails before touching anything.

The previous comment claimed the whole restore was fail-safe with "no
half-applied state". That was never true, and is now documented per target:
`.env` and `users.json` are atomic per file, `apps/` is atomic per directory,
and `app_data/pihole/*` is a non-atomic **merge**. B7 tracks the Pi-hole gap
because fixing it properly requires Pi-hole to be quiesced — a maintenance
window, deliberately not taken on a live DNS service.

## Verification gates

Run locally at the end of each phase:

- `npm run test:unit` — **102 pass, 0 fail** (99 before the backup work added
  3 tests). Three consecutive clean runs.
- `npm run test:integration` — **14/14 suites, exit 0**. Three consecutive clean
  runs after the harness fix.
- `test/restore-hardening.test.js` — 9/9, three consecutive clean runs.
- `test/process-safety.test.js` — 12/12, three consecutive clean runs.
- `npm audit --omit=dev --audit-level=high` — 0 vulnerabilities.
- `git diff --check` — clean.
- No `server.js` process with `ppid=1` survives a test run. Production server
  (pm2 pid 1639, ppid 1627) stayed at `/api/health` = 200 throughout and was
  never signalled.

## Open items

- **GitHub Actions: UNOBSERVED.** `gh` is unavailable and the unauthenticated API
  returns 404, so no run ID, conclusion, or duration can be read. Local results
  are reported as local results; nothing here claims CI passed.
- **PWA visual/browser verification: DEFERRED** — no browser available. No
  screenshots were fabricated.
- **B5 (P2)**: `/api/system` has TTL and single-flight caching but does not tell
  the client whether a payload is fresh or served from a stale entry (section 41).
- **B7 (P2)**: Pi-hole restore is a merge, not a replace. Needs a maintenance
  window.
- Release tagging and publication require explicit user authorization; no tag
  or release was created.

## B8 — Update Manager apply/rollback covered end to end; false stash conflict fixed
- `test/update-apply.test.js` (9/9) executes `apply()` and `rollback()` against
  a throwaway git repository: bare origin created with `git init --bare -b
  main`, a seed repo holding copies of the real `services/*.js`, and a fresh
  clone per test. Because the updater derives its root from `__dirname`,
  requiring the fixture's copy scopes every `git pull`, `npm ci` and
  `git reset --hard` to the fixture. The suite asserts the real repository's
  HEAD, tracked diff and stash list are unchanged.
- Cases covered: update available (backup first, archive 0600, HEAD advances,
  state file records `preSha`/`appliedSha`), `rollback()` (HEAD and file
  content return to the pre-update state, state file removed), local edits
  stashed and reapplied, a genuine stash conflict detected and reported, a
  dirty tree of only untracked files, an upstream commit with broken syntax
  rejected and auto-rolled back, and `apply()` refusing when no update exists.
- Real defect found while writing it: `git stash push` does not stash
  untracked files but still exits 0, so `stashed` was set true even when
  nothing was stashed; the later `stash pop` failure was then reported as a
  conflict on an otherwise clean update. `apply()` now compares `git stash list`
  before and after and only sets the flag when a stash entry really appeared.
- Excluded from the post-pull gate's own unit suite, because the test invokes
  `apply()`/`rollback()`, `npm ci` and git.
- Evidence: update-apply 9/9; `npm run test:unit` 115 pass 0 fail (15 files);
  `npm run test:integration` 15/15; `npm audit --omit=dev` 0; 0 leftover
  `/tmp/arugen-b8-*`; no orphan processes; production `/api/health` 200 with
  PID 1639 unchanged.

## Unauthenticated Pi-hole data exposure closed; public surface locked by test
- Three Pi-hole paths were reachable without any token because the global
  `/api` middleware exempted them: `/api/apps/pihole/status` (full snapshot:
  default gateway IP, container internals, port-53 process owners, gravity and
  query statistics, versions), `/api/pihole/health` (internal Pi-hole URL plus
  an FTL login per anonymous request) and `/api/apps/pihole/health`.
- The frontend calls all three through `api()`, which attaches the Bearer
  token, so no user-facing behaviour depended on them being public. The
  allowlist is now `/login`, `/refresh`, `/health`, `/health/ready`,
  `/bootstrap`, `/system/uptime`, with the justification for each recorded in
  the code.
- `test/security.test.js` had asserted `/api/pihole/health` was public; that
  expectation is inverted to 401-without-token and 200-with-token, and its
  Pi-hole health probe now authenticates so it stops skipping for the wrong
  reason.
- `test/public-api-surface.test.js` (5/5) pins the allowlist structurally and
  asserts 401 for sensitive and non-existent `/api` paths without a token.
- Housekeeping: 50 stale `/tmp/arugen-test-*` directories (404 KB total) from
  earlier aborted and failed runs were removed. Measured first: a clean
  integration run leaves the count unchanged (50 to 50), so this was residue,
  not a live leak, and no running process held any of them.
- Evidence: integration 16 suites PASS; unit 115 pass 0 fail; audit 0;
  production `/api/health` 200 with PID 1639 unchanged.

## A transient fork failure no longer resets a healthy install
- Two timing-sensitive unit failures were captured under full-suite load, and
  one was in product code: `node --check` failed on `services/terminal-ticket.js`
  while the file was valid, which `validateTree()` would have treated as a
  broken tree and answered with `git reset --hard` + `npm ci` on a healthy
  install.
- `checkSyntax()` now fails immediately on a stderr `SyntaxError` and retries
  the ambiguous case twice before still failing closed. Exported and covered:
  a valid file passes, and a broken file rejects in under 4 s, which is what
  proves the fail-closed path is not retried.
- `test/harness-orphan.test.js` was discarding the child's stderr, so a boot
  failure showed only "child harus keluar normal"; it now reports the child's
  output, allows 120 s for the ephemeral boot, and reclaims the tmp directory
  the deliberately abrupt child leaves behind.
- `spawn-server.js` `freePort()` kept its `used` set inside the function, so it
  remembered no port at all; the set is now module-level and the port range is
  checked, with a comment that it is a per-process counter, not a free-port
  probe.
- Verification: 11 consecutive clean full unit runs at 117 pass 0 fail, versus 2
  failures in the 6 runs before. One unexplained 116/117 run followed the last
  edit and did not reproduce in the next 11 runs; recorded as reduced, not
  eliminated.

## Firewall apply() no longer calls a skipped DENY rule a success
- `apply()` logged per-rule iptables failures to the console and still returned
  `success: true`; the route and the dashboard repeated the claim, so a DENY
  rule that never reached iptables looked applied to the operator while
  rules.json still listed it.
- `apply()` now returns the failed rules with label, action and error, sets
  `partial: true` and `success: false`, and states that the firewall no longer
  matches the config. Failures are reported rather than rolled back: reverting
  would also remove the rules that did apply. Both routes log each skipped rule
  to security.log as `FW_APPLY_SKIP`, and the network page lists them instead of
  showing a green tick.
- `apply()` accepts an optional `run` seam, letting `test/firewall-apply.test.js`
  (7/7) exercise it with a stub and a temp `FIREWALL_DIR` — no iptables call,
  no production file. Coverage: all rules applied, one failing deny rule, all
  rules failing, disabled removing the chain, the INPUT jump added once and not
  duplicated, and apply() never rewriting rules.json.
- `toast()` gained an optional duration for the longer failure list; all 95
  existing one-argument call sites are unchanged.
- Verification: unit 124 pass 0 fail (16 files); integration PASS three times
  full plus once isolated; audit 0; production `/api/health` 200.

## App install: a pull that fails mid-stream now answers

- `POST /api/apps/install` passed an empty error callback to
  `docker.modem.followProgress`, so a pull failing after the stream opened left
  the request unanswered: the spinner ran until the browser gave up, with no
  message and no log entry. A container that was created but failed to start
  also stayed behind holding its name, turning the next attempt into an opaque
  "name already in use".
- The sequence moved to `services/appstore/install.js` with an injected docker
  object. It settles once, reports `{ok:false, phase, error}` for pull, create
  and start failures, and removes a container it created when start() fails. The
  route returns 500 naming the phase and logs `APP_INSTALL_FAIL`.
- `test/app-install.test.js` (7/7) uses a fake docker: no pull, no container,
  host Docker untouched. It covers the mid-stream failure that used to hang, the
  cleanup after a failed start, a late error not deleting a running container,
  and `settleOnce` allowing a single answer.
- Verification: unit 131 pass 0 fail (17 files); integration PASS; audit 0;
  install route early returns re-checked live (400/400/400/401); production
  `/api/health` 200.

## The privileged-command audit trail, and the log it was polluting

- `services/executor.js` offered an audit hook no caller used, and it fired only
  on success, so failed privileged commands left no trace. Failures now log as
  `HOST_EXEC_FAIL`.
- Failure text kept only `e.message`; stderr -- where the real reason lives --
  was dropped. `formatFailure()` appends it: "Cannot find device \"eth9.4242\""
  now reaches the operator instead of "Command failed".
- Verifying that exposed a bigger problem: ephemeral test servers appended to the
  production `security.log` and could rotate it away. The log path is now one
  `SECURITY_LOG` const with an `ARUGEN_SECURITY_LOG` override that the harness
  points into its temp dir; production is unchanged without the variable.
- `test/log-injection.test.js` was reading the repo log while attacking the temp
  server. It now reads the server under test.
- `test/security-log-isolation.test.js` 4/4: entry lands in the temp log, and the
  repo log is byte-identical afterwards (size, mtime, inode). Removing the
  override fails 2 of 4 and grows the real log during the run.
- Verification: unit 153 pass 0 fail (18 files); integration PASS (17 suites, 200
  TAP assertions); production security.log 0 bytes growth across a full run;
  audit 0; 0 temp leftovers; production `/api/health` 200.
