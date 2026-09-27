# ARUGEN OS — DECISION LOG

## 2026-09-27 12:54 UTC — CI EACCES root cause and fix
DATE/UTC:
2026-09-27 12:54 UTC (elapsed 20171s)

WHAT:
Fixed the reported CI blocker `EACCES: permission denied, mkdir
'/mnt/harddisk/firewall'` in `test/core-ops.test.js`. Two parts: (1)
`services/firewall.js load()` is now a pure read and no longer creates
directories; (2) `test/core-ops.test.js` is hermetic, pointing all data dirs at
a `mkdtemp` directory before any module require.

WHY:
`load()` called `fs.mkdirSync(RULES_DIR, {recursive:true})` outside its
try/catch. `RULES_DIR` defaults to `/mnt/harddisk/firewall`, absent on a GitHub
runner and uncreatable by the non-root runner user, so a read function threw.
That single throw aborted the core-ops suite. Reproduced exactly on this host:
running the old `load()` as `nobody` with the rules dir absent under an
unwritable parent produced `EACCES: permission denied, mkdir ...`. The new
`load()` returns `{enabled:false, defaultInput:'ACCEPT', policies:[], rules:[]}`
under the identical condition.

ALTERNATIVES:
- `chmod 777 /mnt/harddisk[/firewall]` — REJECTED: weakens production
  permissions globally and does not help CI, where the directory does not exist
  and the parent is not writable by the runner user.
- Skip / delete the test — REJECTED: hides the failure, forbidden.
- Weaken assertions — REJECTED: forbidden.
- `continue-on-error` / `|| true` — REJECTED: masks failures.
- Add an ad hoc `ARUGEN_TEST_DATA_DIR` variable — REJECTED as unnecessary: the
  repository already has the correct, in-use mechanism
  (`ARUGEN_DATA_DIR` / `ARUGEN_FIREWALL_DIR` via `services/paths.js`), already
  used by `test/helpers/spawn-server.js`, `test/users-store.test.js` and
  `test/restore-hardening.test.js`. Introducing a parallel variable would be
  duplicate configuration for no gain. The fix reuses the existing convention.

EVIDENCE:
- OLD code, non-root, absent dir under unwritable parent: `EACCES: permission
  denied, mkdir '/mnt/harddisk/...'` (identical to the reported CI error).
- NEW code, same condition: returns defaults, exit 0.
- `test/core-ops.test.js` as user `nobody` with no `/mnt/harddisk/firewall`:
  13/13 pass.
- `npm run test:unit`: 96 pass, 0 fail (was 92; +4 regression tests).
- `npm run test:integration`: 14/14 suites pass.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities.
- `node --check server.js`, `node --check services/firewall.js`: clean.
- `git diff --check`: clean.
- Production `/mnt/harddisk/firewall/rules.json` untouched (mtime unchanged,
  Sep 20 14:11, 83 bytes).

IMPACT:
Read-path resilience: `GET /api/firewall` and `/api/firewall/rules` can no
longer return 500 merely because the rules directory cannot be created (absent
on first boot, read-only media, wrong path type). Firewall default posture is
UNCHANGED and still dormant (`enabled:false`, `defaultInput:ACCEPT`, no
INPUT-policy enforcement). `save()` — the write path — still creates the
directory and still throws on failure, so write integrity and operator-visible
errors are unchanged. No iptables, routing, SSH, Tailscale, Docker, Pi-hole or
storage behaviour was touched. No test was weakened, skipped, or deleted.

## 2026-09-27 12:50 UTC — CI observability limitation
DATE/UTC:
2026-09-27 12:50 UTC

WHAT:
Recorded that GitHub Actions results cannot be observed from this host.

WHY:
`gh` CLI is not installed and the unauthenticated GitHub API returns HTTP 404
for `Ariel14082005/ARUGEN_OS`, so the repository is not publicly listable and
no run ID can be retrieved. The prompt forbids claiming CI status without
evidence.

ALTERNATIVES:
- Guessing CI passed because local tests pass — REJECTED: fabrication.
- Installing gh and attempting to authenticate — REJECTED: no credentials are
  available on this host, and inventing a token is out of scope.

EVIDENCE:
- `gh: command not found`
- `https://api.github.com/repos/Ariel14082005/ARUGEN_OS/actions/runs` -> 404
  `{"message":"Not Found"}`

IMPACT:
`CI_STATUS: UNVERIFIED`. The local evidence substitute is to execute the exact
CI command set from `.github/workflows/ci.yml` and report those results. The
final release report must state that CI was not observed, rather than implying
it passed.

## 2026-09-27 13:20 UTC — Ephemeral test server leak (P1)
DATE/UTC:
2026-09-27 13:20 UTC (elapsed 21910s)

WHAT:
`test/helpers/spawn-server.js` now reaps every ephemeral server it spawns on
all parent-exit paths (process exit, SIGINT/SIGTERM/SIGHUP, uncaughtException,
unhandledRejection, and failed `waitForHealth`). Added
`test/harness-orphan.test.js` (3 tests) proving no server survives a parent
that exits without `close()`.

WHY:
An aborted probe run left two ARUGEN OS server processes running with ppid=1.
On the 1.8 GB STB this was not cosmetic:

- `GET /api/system` first request: 11,027 ms and 11,205 ms with the orphans.
- Same endpoint, same code, orphans reaped: 833 ms and 1,108 ms.
- Warm (TTL cache) was always 22-96 ms, so the application cache and
  single-flight were never the problem — contention was.
- The host was at 89 MiB free / 258 MiB available with 2.3 GiB swap in use.

Sustained contention is the most plausible mechanism for the intermittent
`security.test.js` integration failure (failed once, passed twice).

ALTERNATIVES:
- Optimise `/api/system` (it does `await si.networkStats()` serially after its
  `Promise.all`) — REJECTED: measured at 18-67 ms, so parallelising it is a
  refactor with no measurable benefit. Rejected per section 40/18
  ("measure before optimizing", "no refactor without evidence").
- Raise the harness rate limits or add retries to the flaky suite — REJECTED:
  masks the cause and weakens tests.
- `detached: true` plus a pidfile reaper — REJECTED: more moving parts;
  process-group signalling is unnecessary because the parent already knows its
  own children.
- SIGTERM in the exit hook — REJECTED by measurement: the server's graceful
  shutdown waits for keep-alive sockets and force-exits only after 10 s, so
  orphans survived long enough to be measured. Ephemeral instances hold no
  state outside their temp dir, so SIGKILL is correct and deterministic there.

EVIDENCE:
- Latency with orphans: /api/system 11,027 ms then 11,205 ms; warm 22-96 ms.
- Latency after reaping: /api/system 833 ms / 1,108 ms; warm 22-23 ms.
- Negative control: the new test run against the pre-fix harness fails with
  "server temporer masih hidup di http://127.0.0.1:20261 setelah parent exit
  (yatim)"; against the fixed harness 3/3 pass.
- No `server.js` process with ppid=1 remains after unit or integration runs.
- `npm run test:unit`: 99 pass, 0 fail (was 96).
- `npm run test:integration`: 14/14 suites, exit 0.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities.
- Production untouched: pm2 pid 1639, ppid 1627, `/api/health` = 200 before
  and after; it is not a child of any test process and was never signalled.

IMPACT:
Test infrastructure only. No production code, no API, no security control
changed. CI stability and STB resource usage improve; orphaned servers can no
longer accumulate across runs. The test remains a true regression test because
it demonstrably fails on the previous implementation.

## 2026-09-27 — Backup/restore hardening: archive mode, atomic apps swap, honest atomicity docs
DECISION:
- Force backup archives to 0600 in `createBackup`, and tighten the 7 existing
  root-owned production archives to 0600.
- Replace `rmSync(apps) + cpSync(src, apps)` with `swapDir`: stage into a
  sibling dir, swap by rename, roll back if the second rename fails.
- Require a directory source in `swapDir`.
- Stop describing the whole restore as fail-safe / "no half-applied state";
  document atomicity per target instead.
REASON:
- An archive contains `.env` (`ADMIN_HASH`, `PIHOLE_PASSWORD`) and `users.json`
  (bcrypt hashes). `tar -czf` yields 0644 under umask 022, and the backup dir is
  0755, so any local user could read the admin password hash. Measured, not
  assumed: production archives were `-rw-r--r--` and `tar -tzf` shows `.env` at
  the top level.
- The old apps/ commit deleted the live manifest tree first. Any failure during
  the copy lost it, which is the opposite of what a restore should do.
- Reproduced a further hole: `validateTarListing` accepts a regular file entry
  named `apps`, `cpSync` copies it without throwing, and the result was `apps/`
  replaced by a single file with all manifests gone.
- The previous comment overstated the guarantee. Per-target: `.env` and
  `users.json` are atomic per file, `apps/` is atomic per directory, and
  `app_data/pihole/*` is a non-atomic merge. B7 tracks the pihole gap because
  fixing it needs Pi-hole quiesced, which is a maintenance-window decision.
EVIDENCE:
- Repro of finding 3 before fix: `apps/ isFile=true`, `keepme masih ada? false`.
  After fix: rejected with "sumber bukan direktori", tree intact, still a dir.
- `test/restore-hardening.test.js`: 9/9, 3 consecutive clean runs.
- `npm run test:unit`: 102 pass, 0 fail.
- `npm run test:integration`: 14/14 suites, exit 0.
- All 7 production archives pass `gzip -t` after the chmod; service runs as
  root so its own access is unaffected.
IMPACT:
Real data-integrity and confidentiality fix on a live STB, done without
touching any production data file: no archive was rewritten, no restore was run,
and only file modes changed. Tests exercise `swapDir` with temp paths because
`restoreBackup` targets `ROOT/apps` and must never run against production
manifests in a unit test.

## 2026-09-27 — Release-gate audit by executing each gate, not by reading the checklist
DECISION:
- Ran every release gate in `docs/RELEASE.md` that is checkable without
  touching production, using CI's own commands where CI has them, and
  recorded the result rather than assuming.
- Added `test/mutation-authz.test.js` to turn the "RBAC admin + CSRF on all
  mutations" gate into an automated, structural regression test.
- Fixed the `test/users-store.test.js` temp-dir leak and removed 46 stale
  scratch dirs plus a 114 MB stale CI-simulation clone from `/tmp`.
REASON:
- The CSRF gate was enforced by a single global middleware, so it read as
  covered while nothing tested it. A path added to the allowlist later
  would have silently passed review.
- Host pressure: the first integration run of the new suite failed with
  "server tidak siap dalam timeout". Cause was measured, not guessed: load
  average 13.16 with 193 MB free of 1.8 GB, caused by two `opencode`
  processes using ~1 GB, not by application code (production was at 1.2%
  CPU / 7.6 MB RSS throughout). The run passed once pressure dropped.
- `/tmp` is tmpfs, so leaks there consume RAM, which is the binding
  constraint on this device. 114 MB of a finished CI-simulation clone was
  pure waste.
EVIDENCE:
- Gates verified: `npm audit` 0; CI secret scan clean; `.env` never tracked
  and never committed; full-history scan for private keys/tokens clean;
  bcrypt cost 12 at every hash site; fail-closed login requires `ADMIN_HASH`
  to start with `$2`; reboot has 10 s cooldown + password re-auth + mutex;
  versions agree on `5.7.0-beta` across package.json, install.sh, README,
  CHANGELOG, package-lock and SECURITY.md; LICENSE MIT present; all required
  docs present; TERMINAL_ENABLED=false by default; no default password in
  `.env.example`, installer generates a random admin password, and
  `services/pihole/config.js` has no static default.
- Corrections made to my own earlier claims: the `arugen-m7-*` leak is
  184 KB of near-empty dirs, not the 115 MB I first reported (that figure
  included the separate `arugen-ci-sim` clone); and the version check
  looked inconsistent only because a regex truncated the `-beta` suffix.
- `PIHOLE_PASSWORD=admin` does appear in two old commits, so the history
  gate is not perfectly clean. It is the well-known upstream default, not a
  real credential, and history rewriting is forbidden, so it is recorded as
  accepted rather than purged.
- New suite 71/71; negative control disables the CSRF branch and 42
  assertions fail; `server.js` restored and verified byte-identical to HEAD.
IMPACT:
No production code changed. The gate checklist now has evidence behind it,
and one previously untested security control has a real regression test.

## 2026-09-27 — Update Manager audit: the post-update gate was weaker than CI
DECISION:
- `validateTree()` now derives its unit suite from `package.json` (11 of 14
  files) instead of a hardcoded 2, and syntax-checks `public/js/**` as well.
- Excluded from that suite, each for a stated reason: `process-safety` and
  `harness-orphan` (spawn processes/servers; CI covers them) and
  `update-validate` (calls `validateTree()`, so including it would recurse).
- A `stash pop` conflict is recorded and surfaced instead of swallowed.
- The auto-rollback message now distinguishes "rolled back" from "rollback
  itself failed".
- Gate timeouts raised: syntax 20->30s, `npm ls` 60->120s, unit 90->240s.
REASON:
- The release checklist asks the update manager to verify with
  "syntax+npm ci+unit test" and auto-rollback on failure. It was running 2 of
  13 unit files, so a broken update could be declared healthy. That is the
  single gate whose failure leaves an operator with a broken device.
- Frontend JS was never checked, so a broken `public/js` file passed the gate
  and then took down the dashboard. Verified the files are CommonJS, so
  `node --check` is valid for them.
- The swallowed `stash pop` conflict was the worst of the three: a conflicted
  working tree reported as a successful update, with the changes still in the
  stash and conflict markers possibly surviving a syntax-only check.
- The rollback message overclaimed recovery, the same class of problem as the
  backup atomicity comment in 9a7d5a0.
- Timeout risk is real here, not theoretical: the gate runs ~45 subprocesses,
  and this host was measured at load 13 with 193 MB free. A false gate failure
  would trigger `reset --hard` + `npm ci` on a healthy install.
EVIDENCE:
- `test/update-validate.test.js`: 4/4, 8 consecutive clean runs, including a
  negative control that plants a broken `.js` under `services/` and asserts the
  gate rejects it, then cleans up (serialised, plus exit-time cleanup).
- `npm run test:unit`: 106 pass, 0 fail (14 files, was 13).
- `npm run test:integration`: 15/15 suites, exit 0.
- Recorded honestly: one early run of the new test failed once, cause not
  root-caught, 8 runs clean since. Timeout increase is the mitigation, not a
  proven fix.
IMPACT:
No update was applied and no production file was modified; the change is to the
code path that would run one, plus a test. Production server untouched
(`/api/health` 200 throughout).

## 2026-09-27 - B8: proving `stashed` instead of assuming it, and testing the
## updater against a copied fixture rather than an overridden ROOT
- DECISION: in `apply()`, treat `git stash push` as successful only when
  `git stash list` actually grew. When a working tree is dirty only because of
  untracked files, the stash saves nothing and `stash pop` fails with "no
  stash entries" — which the new conflict detection would have surfaced as a
  false "konflik" warning on an otherwise clean update.
- DECISION: the B8 test requires the updater from a throwaway clone
  (fixture git repo with real `services/*.js` copied in) instead of adding an
  env override for the install root. An env override would be a new
  production-reachable switch that redirects `git pull`, `git reset --hard` and
  `npm ci`; a copied fixture cannot touch the real repository at all.
- REASONING: the first assertion of the suite is that the real repository is
  untouched, because a test that could reset the operator's install tree would
  be worse than no test. The first fixture attempt failed before reaching the
  updater: pushing `HEAD:refs/heads/main` into a bare repo leaves the bare
  HEAD dangling, so the clone had no checkout and `HEAD..origin/main` was an
  unknown revision. Fixed with `git init --bare -b main`.
- REASONING: two test failures were my test being wrong, not the product. A
  fresh clone already contained the previous test's published content, so
  "restored to the old value" was the wrong invariant; the real one is "content
  equals the pre-update content". And asserting the real repository was clean
  would forbid running the suite with uncommitted work, so the invariant is
  "unchanged from the moment the test started".
- EVIDENCE: `test/update-apply.test.js` 9/9, including a negative control
  (an upstream commit with a syntactically broken `.js` must be rejected and
  auto-rolled back), a genuine stash conflict that must be reported, and the
  untracked-only regression for the bug above. `npm run test:unit` 115 pass 0
  fail; `npm run test:integration` 15/15; 0 temp leftovers; no orphans.
- IMPACT: no production file or process was touched; `/api/health` 200
  throughout, PID 1639 unchanged. The test is excluded from the post-pull
  gate's own suite because it invokes `apply()`/`rollback()`, `npm ci` and git.

## 2026-09-27 - The tokenless allowlist is an attack surface, not a convenience list
- FINDING: the global `app.use('/api')` middleware exempted nine paths from
  auth. Three were Pi-hole endpoints that no pre-login flow needs:
  `/api/apps/pihole/status` returned the whole snapshot to anonymous callers
  (default gateway IP = LAN topology, container name/image/id/state, the
  process owners of port 53, gravity sizes, query totals, versions);
  `/api/pihole/health` returned the configured internal Pi-hole URL and did an
  FTL login on every anonymous request; `/api/apps/pihole/health` returned
  health. The only callers are frontend pages using `api()`, which already sends
  the Bearer token, so the exemptions cost security and bought nothing.
- DECISION: allowlist reduced to `/login`, `/refresh`, `/health`,
  `/health/ready`, `/bootstrap`, `/system/uptime`, with the reason for each
  written beside it. Adding a public endpoint now requires editing a list that
  explains itself.
- DECISION: lock it with a structural assertion plus a black-box sweep, in
  `test/public-api-surface.test.js`. The structural half compares the literal in
  server.js against the approved set, so a new public endpoint is visible in
  review; the black-box half asserts 401 for sensitive and non-existent `/api`
  paths without a token, which also means a route that does not exist yet cannot
  leak later without a deliberate change.
- DECISION: `/api/bootstrap` stays public. It leaks SMART device names, tool
  versions and whether users exist, but the installer screen needs it before any
  account exists, and trimming the disk detail would remove the one thing that
  makes the screen useful. Accepted and documented rather than silently left.
- SELF-CORRECTION: my first pass at this audit used a regex that only looked
  for inline per-route guards and reported `/api/backup`, `/api/update/apply`
  and `/api/system/uptime` as unauthenticated. All wrong: auth is a global
  middleware, and Pi-hole routes live in `routes/pihole.js`, not server.js. Two
  nearly opposite false conclusions from grepping one file. The fix was to read
  the middleware and the route module before claiming anything, and to assert
  behaviour over HTTP instead of trusting a source parse.
- EVIDENCE: public-api-surface 5/5; security.test.js 37 pass 0 fail 1 skip;
  integration 16 suites PASS; unit 115 pass 0 fail; audit 0; production
  `/api/health` 200, PID 1639 unchanged.

## 2026-09-27 - A failed fork is not a broken tree; and never discard a test's error output
- FINDING: with the unit suite running at full concurrency, `node --check`
  failed on `services/terminal-ticket.js`, a valid file. `validateTree()`
  counted that as a broken tree, and `apply()` responds to a broken tree with
  `git reset --hard` + `npm ci`. So a busy 1.8 GB device could reset a healthy
  install for a reason that has nothing to do with the update.
- DECISION: separate the two failure meanings. stderr containing "SyntaxError"
  fails immediately (fail-closed, no retry); anything else is treated as
  ambiguous and retried twice with a short backoff, still failing closed if it
  persists. Chosen over a blanket timeout increase, which would have made a
  genuinely broken file slower to reject without addressing the cause, and over
  swallowing the error, which would make the gate unable to fail at all.
- FINDING: `harness-orphan.test.js` asserted only on the child's exit code and
  discarded stderr, so a boot failure was reported as "child harus keluar
  normal" with no cause at all. Three test-authoring mistakes in this sprint
  shared that shape: keeping only a pass/fail count, grepping a run's output
  away, or assuming a rerun that passed meant the first run was fine.
- DECISION: keep the diagnostic, not just the assertion. The test now prints the
  child's stderr and stdout in the failure message, and it reclaims the tmp dir
  the deliberately-abrupt child leaves behind.
- DEAD CODE: `freePort()` created its `used` set inside the function, so it
  never remembered one port, and `p > 65500` fell through the loop and returned
  an out-of-range port. Fixed to a module-level set with the range actually
  checked, and a comment stating it is a per-process counter rather than a real
  probe for a free port, so nobody builds on the stronger claim.
- EVIDENCE: after the changes, 11 consecutive full unit runs at 117 pass 0 fail,
  against 2 failures in the 6 runs before. Stated honestly: one unexplained
  116/117 run occurred immediately after the final edit and did not reproduce in
  the following 11 runs. The flake is reduced, not proven eliminated, and the
  captured stderr is what will make the next occurrence diagnosable rather than
  another mystery.

## 2026-09-27 - A skipped DENY rule is a security finding, not a log line
- FINDING: `apply()` in services/firewall.js caught each rule's failure,
  logged it with `console.error`, and continued, then returned `success: true`.
  The route spread that over its own `success: true`, and network.js showed a
  green "Aturan disinkron ke iptables (N ferramentas)". A DENY rule that
  iptables refused was reported as applied while rules.json still listed it, so
  the operator had a green checkmark for a block that does not exist. Same
  family as the update-manager overclaiming fixed in 2090393, found by asking
  the same question of every privileged code path.
- DECISION: report the failure, do not roll it back. `apply()` returns
  `failed: [{label, action, error}]`, `partial: true` and `success: false` when
  any rule did not make it in, and the message says the firewall no longer
  matches rules.json. Reverting was rejected: un-flipping the chain would remove
  the rules that did apply, including protections, and the operator's real need
  is to know which rule is missing, not to be handed a second wrong state.
- DECISION: skipped rules go to security.log as FW_APPLY_SKIP. A missing
  enforcement rule is audit information, not only a UI message.
- DECISION: give `apply()` an optional `run` seam so it can be tested without
  touching the host firewall. The alternative, testing against real iptables, is
  not available here by policy, and an untestable privileged path is how the
  original defect survived. The seam is a parameter with a real default, so
  production behaviour is unchanged.
- EVIDENCE: test/firewall-apply.test.js 7/7 with a stub runner and FIREWALL_DIR
  in a temp dir; unit 124 pass 0 fail (16 files); integration PASS on three
  consecutive full runs and on the suite alone; audit 0; production
  `/api/health` 200, PID 1639 unchanged.
- PROCESS NOTE: an integration run failed once on files-access.test.js during
  this change and did not reproduce in three full runs plus an isolated run. The
  cause was mine, not the runner's: the runner uses `stdio: 'inherit'`, so the
  subtest failure was in the output, and my grep pattern required `^not ok`
  while subtest failures are indented. Gate runs now save the full log to a file
  and the log is what gets read, instead of a filtered pipe.

## 2026-09-27 - A callback that swallows its error is a hang, not a failure
- FINDING: `POST /api/apps/install` used `docker.modem.followProgress(stream,
  onFinished, () => {})`. An empty error callback meant a pull that failed after
  the stream opened never answered the request: the App Store spinner ran until
  the browser gave up, with no message and no log entry. Neighbouring it, a
  container created successfully but failing to start stayed behind holding its
  name, so the retry died with "name already in use" and the operator had no way
  to read that as a symptom.
- DECISION: extract pull/create/start into `services/appstore/install.js` with
  an injected docker object. Not a refactor for its own sake: the reason is that
  the failure paths were unreachable by any test while living inline in a
  1806-line server.js, and an untestable privileged path is how the empty
  callback survived.
- DECISION: settle once, report the phase, and clean up a container this call
  created when start() fails. Cleaning up was chosen over leaving it because the
  name collision converts a retryable failure into a confusing one; NOT cleaning
  up on a late error after the container is already running, because deleting a
  working install to honour a stale error is the more damaging mistake.
- EVIDENCE: test/app-install.test.js 7/7 against a fake docker — nothing pulled,
  no container created, host Docker untouched. The mid-stream failure is the
  regression test for the original defect. The route's early returns were
  re-checked on a live instance after rewiring (400/400/400/401).

## 2026-09-27 - The security log has to be real, or it is not evidence
- FINDING 1: `executor.run()` documents an audit hook and accepts
  `opts.audit`/`auditLogger`. No caller passed them, and the hook fired only on
  success. So no privileged command left a trace, and failures -- the ones an
  operator actually needs -- were the ones guaranteed to be missing.
- FINDING 2: the same funnel discarded stderr on failure, so every privileged
  error reached the UI as "Command failed: ip link delete eth9.4242" with the
  reason ("Cannot find device") thrown away.
- FINDING 3, found while verifying 1 and 2: the harness redirects data, users,
  backup, firewall and .env, but not the security log. Every ephemeral server
  appended to the live production log and could rotate it away at 5MB. Test
  entries were indistinguishable from real ones in the file an investigation
  depends on, and `test/log-injection.test.js` was passing on exactly the
  pollution it caused.
- DECISION: log every privileged failure as `HOST_EXEC_FAIL`, keep the success
  hook opt-in (a read-only `ip link show` on page load is not an event), and put
  the stderr tail into the error text. Four hand-built copies of the log path
  become one `SECURITY_LOG` const with an `ARUGEN_SECURITY_LOG` override;
  production behaviour is unchanged when the variable is absent.
- EVIDENCE: 4/4 isolation tests assert the temp log receives the entry and the
  repo log is byte-identical afterwards -- size, mtime AND inode, so a rotation
  is caught. Removing the override fails 2 of 4 and grows the real log by 195
  bytes in one run. Full unit+integration run leaves it at 0 bytes growth.
- NOTE ON A FALSE PASS: the log-injection suite previously read the repo log
  while attacking the temp server, so it would have failed on a clean machine and
  passed on a polluted one. Worth remembering: a test asserting on shared state
  can be made to pass by the very bug it is looking for.
