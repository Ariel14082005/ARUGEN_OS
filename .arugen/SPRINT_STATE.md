# ARUGEN OS 48-HOUR SPRINT STATE

START_UTC:
2026-09-27 07:18:33 UTC

DEADLINE_UTC:
2026-09-29 07:18:33 UTC

CURRENT_PHASE:
Privileged-path honesty audit, five paths done. The update gate could read a
transient fork failure as a broken tree; firewall apply() reported a skipped
DENY rule as a successful sync; app install passed an empty error callback to
followProgress, so a pull failing mid-stream never answered the request. All
three now report what actually happened and are covered by tests. Pi-hole public
exposure closed earlier. B8 done, B7 deferred. No P0/P1 open.

CURRENT_PRIORITY:
P2 — no P0/P1 open
LAST_VERIFIED_COMMIT:
02257f0 (fix(audit): privileged failures reach the security log, and stop
         polluting the real one)
ab10067 (fix(pihole): stop/restart failures must not read as success)
09151b8 (fix(update): a failed git fetch must not read as "already up to date")
07c6bf4 (fix(apps): a pull that fails mid-stream must answer the request)
30e809c (fix(firewall): stop reporting a skipped DENY rule as a successful sync)
654244a (fix(update): stop a loaded host from auto-rolling back a healthy install)
26ddd9d (fix(security): stop exposing Pi-hole status, health and version publicly)

LAST_VERIFIED_COMMIT:
c116eab (test(update): execute apply/rollback end to end, fix false stash conflict)
2090393 (fix(update): strengthen the post-update gate and stop overclaiming (P1))
e6c95ce (test(security): assert admin+CSRF on every mutating route (P1 gate))
32b8133 (feat(system): expose explicit cache age and staleness in API (P2, sec 41))
9a7d5a0 (fix(backup): 0600 on secret archives, atomic apps restore (P1/P2))
438c512 (test(harness): do not count zombies as server orphans)
72cd7a6 (test(process): remove timing races in process-safety assertions)
fcf8eab (fix(rbac): admin-gate GET /api/firewall (P2 info disclosure))
e22b04f (test(harness): kill ephemeral servers on parent exit (P1 leak))
994f7d3 (fix(fw): CI EACCES - firewall load() was not read-only (P1))

LAST_CI_RUN:
UNKNOWN — GitHub Actions run ID cannot be observed from this host.

CI_STATUS:
UNKNOWN — UNVERIFIED. `gh` CLI is not installed; the unauthenticated GitHub
API returns HTTP 404 for this repository, so no run status can be retrieved.
Do NOT report CI as green. Local execution of the exact CI command set is the
only available evidence and it currently passes.

OPEN_BLOCKERS:
1. CI result not observable from this host. DEFERRED — TOOLING UNAVAILABLE
   (no gh CLI, no credentials, API 404). Not fixable by code.
2. Intermittent `security.test.js` integration failure: RESOLVED BY CAUSE.
   The responsible defect was the harness server leak (e22b04f, ~10x latency
   and memory pressure). Three consecutive full integration runs after the
   fix: PASS, PASS, PASS, 0 orphans each.
3. Backup/restore audit (section 36, B6) DONE in 9a7d5a0: archive mode forced
   to 0600 (production copies were 0644 and hold ADMIN_HASH/PIHOLE_PASSWORD);
   apps/ restore made atomic after rm-then-copy was found to delete the live
   tree first; type guard added after a file entry named `apps` was shown to
   replace every manifest with one file; overstated "fail-safe" comment
   replaced with per-target atomicity. B7 opened for the pihole merge gap,
   deliberately deferred because it needs Pi-hole quiesced.
4. docs/SPRINT-LOG.md did not exist; created from verified `git log` (all 30
   cited hashes checked against history). Note: no doc actually required it,
   the earlier checkpoint asserting a release-checklist requirement was wrong.
5. B5 (section 41) DONE in 32b8133: additive `_meta` (cached/coalesced/
   stale/age_ms/ttl_ms) on the three cached dashboard endpoints, and a failed
   fresh computation now falls back to the last good payload marked stale
   instead of 500. stale path is review-verified only, not covered by a test.
6. Release-gate audit (docs/RELEASE.md) run gate-by-gate: audit 0, CI secret
   scan clean, .env never tracked/committed, full-history token scan clean,
   bcrypt cost 12, fail-closed login, reboot cooldown+re-auth, versions agree
   on 5.7.0-beta across 6 files, LICENSE MIT, no default passwords. Added
   test/mutation-authz.test.js (71/71, negative control fails 42 assertions)
   so the "admin+CSRF on all mutations" gate is actually tested. Fixed the
   users-store temp-dir leak (46 stale dirs, 0 after a full run).
   Two self-corrections recorded in DECISIONS.md: the leak was 184 KB not
   115 MB, and the version mismatch was a regex artifact.
7. Update Manager audit (release gate "verifikasi syntax+npm ci+unit test"):
   gate ran only 2 of 13 unit files (now 11, derived from package.json),
   frontend JS was never syntax-checked (now 20 files under public/js),
   a stash-pop conflict was swallowed while reporting success (now recorded
   and surfaced), and a failed auto-rollback still claimed recovery (now
   reported accurately). Gate timeouts raised after measuring host load.
   Covered by test/update-validate.test.js (4/4, 8 clean runs).
8. Flaky unit tests found and fixed: process-safety.test.js sampled a fixed
   450 ms window and its 'exc' snippet could truncate stderr via a
   process.exit() race (72cd7a6); harness-orphan.test.js counted freshly
   reaped zombies as orphans (438c512). Both verified by repeated runs.
9. PWA visual/browser verification. DEFERRED — BROWSER UNAVAILABLE.
10. Unauthenticated Pi-hole exposure closed in 26ddd9d: `/api/apps/pihole/
   status`, `/api/pihole/health` and `/api/apps/pihole/health` were exempt from
   the global `/api` auth middleware and returned gateway IP, container
   internals, port-53 owners, query stats and the internal Pi-hole URL to
   anonymous callers; all three are only used by frontend code that already
   sends a token. Allowlist cut to 6 entries, and
   test/public-api-surface.test.js (5/5) now pins it structurally and asserts
   401 for /api paths outside it, including non-existent ones.
11. Update-gate reliability, 654244a: `node --check` failed once on a VALID
   file under full-suite load; validateTree() read that as a broken tree, which
   apply() answers with `git reset --hard` + `npm ci`. checkSyntax() now fails
   fast on stderr SyntaxError and retries only the ambiguous case. Also made
   harness-orphan report the child's stderr (it was discarding the cause of boot
   failures), gave it a 120 s boot window, had it reclaim the tmp dir the
   abrupt child leaks, and fixed spawn-server freePort()'s `used` Set that lived
   inside the function. 11 clean full unit runs at 117 pass 0 fail after the
   change vs 2 failures in the 6 runs before; ONE 116/117 run right after the
   last edit did NOT reproduce in the following 11 runs, so the flake is
   reduced, not eliminated.
12. Firewall apply(), 30e809c: per-rule failures were caught, console-logged
   and swallowed, then reported as success by the route and the dashboard, so a
   DENY rule absent from iptables showed a green tick. apply() now returns the
   failed rules, `partial: true`, `success: false`, and states the firewall no
   longer matches rules.json; failures are logged to security.log as
   FW_APPLY_SKIP and listed in the UI. Not rolled back, because un-flipping the
   chain would drop the rules that did apply. apply() gained a `run` seam so
   test/firewall-apply.test.js (7/7) can drive it with a stub and a temp
   FIREWALL_DIR, with no iptables call and no production file involved.
13. App install, 07c6bf4: `followProgress(stream, onFinished, () => {})` had an
   empty error callback, so a pull failing after the stream opened left the
   request unanswered (spinner until browser timeout, no log). A container
   created but not started also stayed behind holding its name, so the retry
   failed with an opaque "name already in use". Pull/create/start moved to
   services/appstore/install.js with an injected docker, settling once,
   reporting {ok:false, phase, error}, and removing a container it created when
   start() fails. test/app-install.test.js 7/7 with a fake docker — no image
   pulled, no container created, host Docker untouched.
14. Pi-hole lifecycle, ab10067: `stop({t:5}).catch(() => {})` swallowed real
   failures, so stop() that failed still returned {action:'stopped'}, and
   restart() whose stop failed called start() on the still-running container --
   answered with 304 -- and reported 'restarted' having restarted nothing.
   A genuine failure now throws; a container already stopped (304/409/"not
   running") is still treated as success, which was the point of the swallow.
   restart() refuses to start() when the stop did not work. Also:
   containerInfo() returns exists:false both when the container is missing and
   when Docker is unreachable, so Docker being down told operators Pi-hole was
   not installed; and runGravity() swallowed a failed start, blaming FTL.
   test/pihole-lifecycle.test.js 14/14 with a fake docker, no container touched.
15. Update status, 09151b8: a failed `git fetch` left behind a valid
   origin/<branch> ref, so rev-list still returned numbers, behind came back 0,
   and the page showed a green "SUDAH TERBARU" for a check that never ran. Now
   fetchOk:false + fetchError + stale:true, updateAvailable forced false, and a
   neutral CHECK GAGAL badge. 2 new fixture tests (11/11), negative control
   confirmed.
16. Privileged audit, 02257f0: the executor's audit hook had no callers and only
   fired on success, so failed privileged commands left no trace; stderr was
   discarded so errors read "Command failed: ..." with the reason thrown away.
   Now HOST_EXEC_FAIL on every failure and formatFailure() appends the stderr
   tail. Verifying it exposed ephemeral test servers appending to (and able to
   rotate) the production security.log: one SECURITY_LOG const, overridable via
   ARUGEN_SECURITY_LOG, which the harness points into its tmp dir. test/log-
   injection.test.js was reading the repo log while attacking the temp server --
   passing only on the pollution it caused. test/security-log-isolation.test.js
   4/4 asserts the repo log is byte-identical (size, mtime, inode) afterwards.
17. B8 DONE: `test/update-apply.test.js` (9/9) runs `apply()` and `rollback()`
   against a throwaway git repository holding copies of the real
   `services/*.js`, so the shipped updater is the code under test while the
   real repo cannot be pulled/reset/stashed. Writing it exposed a real bug:
   `git stash push` saves nothing for untracked-only dirty trees yet exits 0,
   so `stashed` was set true and the later `stash pop` failure was reported
   as a false "konflik". `apply()` now requires `git stash list` to actually
   grow. `npm run test:unit` 115 pass 0 fail (15 files), integration 15/15,
   0 leftover /tmp dirs, no orphans. B7 remains the only open backlog item.

CURRENT_FILES:
none — working tree clean at 02257f0, in sync with origin/main.

LAST_ERROR:
NONE currently outstanding. Historical: `[integration] FAILED suite:
security.test.js` (attributed to the harness leak, since fixed) and
`[PROC] unhandledRejection TIDAK mematikan proses` (~1 in 10 unit runs,
fixed in 72cd7a6).

ATTEMPTS:
- Attempt 1: full integration -> security.test.js exit 1.
- Attempt 2: isolated security.test.js -> PASS.
- Attempt 3: full run -> PASS 14/14.
- Diagnosis (not blind re-runs): login rate limiter rejected (harness sets
  LOGIN_LIMIT_MAX=1000). Account lockout rejected: registerFail is only
  called from /api/login and only ~2 failures reach the shared 'admin'
  account, below MAX_FAILED=5. Endpoint latency measured instead, which
  exposed 11.0 s cold /api/system.
- Root cause of the latency: two orphaned ephemeral test servers (ppid=1)
  found running, left by earlier aborted probe runs. Reaped -> cold
  /api/system fell to 833-1108 ms. Fixed permanently in e22b04f.
- Anti-loop honoured: no failing patch was retried a third time.

NEXT_TASK:
P2 — B7 is the only open backlog item and needs a Pi-hole maintenance window,
so it is not eligible live. Next useful P2 work is a UI test surface for the
advisory `_meta` fields from B5, which currently has review evidence only, or
extending the fixture-based approach to the reboot job's failure path.

NEXT_COMMAND:
`cd /mnt/harddisk/ARUGEN_OS/Source && sed -n '79,110p' .arugen/BACKLOG.md`

NEXT_COMMAND:
`cd /mnt/harddisk/ARUGEN_OS/Source && git log --oneline -20`

ASSUMPTIONS:
- Sprint start/deadline immutable: epoch 1790493513 / 1790666313.
- The reported CI failure `EACCES: permission denied, mkdir
  '/mnt/harddisk/firewall'` was reproduced directly on this host as a
  non-root user, so the fix addresses the actual condition rather than a
  guess about CI.
- Local test results are representative of CI for pure-Node tests, but CI
  itself is unobserved and must be reported as such.
- Production server identity: pm2 process, pid 1639, ppid 1627,
  GET /api/health = 200. Test harness children are distinct and were the
  only processes signalled or killed during this cycle.

LAST_CHECKPOINT_UTC:
2026-09-27 19:45:00 UTC (elapsed 42307s of 172800s; remaining 130493s)
