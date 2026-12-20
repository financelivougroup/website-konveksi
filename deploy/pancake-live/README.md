# Phase 1 Pancake mirror — Ubuntu host, separate from local pancake-sync

Installation is manual. No server, secret provisioning, database changes or timer activation are part of the build. Never enable two writers for the same database. This is a full mirror, not an incremental import: the existing script can **delete** out-of-scope purchases, lines, products and variations (INHOUSE tag 1229000046, purchases since 2024-12-01). Require a restorable backup, approved shop and schema readiness before enabling writes.

## Prerequisites

* Confirm a **stable loopback-only direct Postgres** mapping to `openship-konveksi-supabase-db` on the intended host. Docker service DNS does not work on the host. No public port, dynamic bridge IP, docker group, Docker socket, gateway URL or guessed local port. If no suitable mapping exists, stop; arrange private connectivity separately.
* Have the DBA verify database `postgres`, dedicated LOGIN `konveksi_pancake_sync` (no superuser, ownership, elevated memberships or BYPASSRLS), CONNECT, public schema USAGE, effective SELECT/INSERT/UPDATE/DELETE on `pancake_products`, `pancake_variations`, `pancake_purchases`, `pancake_stock_items`, SELECT/UPDATE on `pancake_sync_state` with existing id=1, appropriate RLS visibility and compatible columns/unique keys. No DDL needed by the runner. Role flags, policies and target identity **cannot** be established by offline checks. The script sets transaction statement timeout to 600s; host termination need not immediately cancel a backend statement.
* Ubuntu systemd, util-linux flock, system-wide patched Node 22.18+ at `/usr/bin/node` and npm. Pin the approved runtime in host provisioning. Permit outbound DNS and HTTPS to pos.pages.fm. Check available RAM; cgroup cap 1 GiB, one CPU, 48 tasks. One job at a time across modes; lock contention exits 75. Two page workers per collection plus brands; script limits 5000 pages per collection, 50 for brands. Hard service timeout 10 min plus 10s stop, child cap 570s. Timer waits 60s after completion, including failure; not a guaranteed 60s freshness SLA.

## Stage from a reviewed checkout on the intended host

Run as an unprivileged operator with sudo for provisioning only. Fresh install only; stop on existing paths/accounts/units and review rather than overwrite. Build dependencies as the operator. Do not ship the checkout, local env, generic Supabase credentials or test fixture.

```bash
set -eu
cd deploy/pancake-live
/usr/bin/node -v
npm ci --ignore-scripts --omit=dev --no-audit --no-fund
node --check run.mjs
node --check ../../scripts/pancake-sync.mjs
node offline-test.mjs
systemd-analyze verify konveksi-pancake@.service konveksi-pancake.timer
app=/opt/konveksi-pancake
sudo useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin konveksi-pancake
sudo mkdir -m 0755 "$app"
sudo install -m 0644 run.mjs ../../scripts/pancake-sync.mjs "$app/"
sudo cp -R node_modules "$app/"
sudo chown -R root:root "$app"
sudo chmod -R u=rwX,go=rX "$app"
sudo mkdir -m 0750 /etc/konveksi-pancake
sudo chgrp konveksi-pancake /etc/konveksi-pancake
sudo install -m 0644 konveksi-pancake@.service konveksi-pancake.timer /etc/systemd/system/
sudo systemctl daemon-reload
```

Have the secret manager provision `/etc/konveksi-pancake/live.env` directly, regular file owned by `konveksi-pancake`, **0600**. Exactly these keys, one per line; replace placeholders privately. No quotes, whitespace, shell expansion or exports. Use a numeric shop ID and the verified host-side port. The existing script opens this file itself; do not source it. Never log the file or use credentials on a command line.

```text
PANCAKE_API_KEY=<provider-key>
PANCAKE_SHOP_ID=<approved-shop-number>
PGHOST=127.0.0.1
PGPORT=<verified-loopback-port>
PGDATABASE=postgres
PGUSER=konveksi_pancake_sync
PG_PASSWORD=<dedicated-password>
```

## Gates and rollback

```bash
sudo systemctl start konveksi-pancake@check.service  # offline only
sudo systemctl start konveksi-pancake@dry.service    # full provider read, no DB
sudo journalctl -u konveksi-pancake@dry.service -n 20 --no-pager
```

Compare counts with the approved shop and scope. Stop on drift. Dry mode is a separate snapshot, not a guarantee about a later fetch. Only after explicit write approval:

```bash
sudo install -m 0600 /dev/null /etc/konveksi-pancake/allow-sync
sudo systemctl start konveksi-pancake@sync.service
sudo journalctl -u konveksi-pancake@sync.service -n 20 --no-pager
```

Check last_success_at, last_error, counts, sample mappings, duration and a second manual run before scheduling. A partial fetch may **already have committed** before the wrapper flags it; the script gates some purges but can still prune lines. Failure is not proof of rollback. Monitor service failures and stale sync state, not just timer status. Raw child logs are suppressed; inspect restricted sync state for application errors.

```bash
sudo systemctl enable --now konveksi-pancake.timer
systemctl list-timers konveksi-pancake.timer
```

To pause, disable the timer and revoke approval. Let a healthy active run finish; for emergency interruption also stop the sync service and verify database state separately. Restore a prior reviewed bundle only while idle. Disabling does not undo committed data.

```bash
sudo systemctl disable --now konveksi-pancake.timer
sudo rm -f /etc/konveksi-pancake/allow-sync
systemctl status konveksi-pancake@sync.service
```
