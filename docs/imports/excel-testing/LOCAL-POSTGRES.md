# Local PostgreSQL Excel testing

## Scope and verified outcome

This is an explicitly authorized **local-only exception** to the repository's Supabase-MCP database interface rule. Cloud database work still requires Supabase MCP. No cloud operation, frontend configuration change, credential export, dependency installation, deployment or commit was performed during recovery.

The existing owned test container and volume were retained. Initialization was incomplete: the local administrator existed, but the test role and database did not. Recovery created only the missing restricted role/database and applied local privileges.

Verified against PostgreSQL 16.15:

- Raw staging: **2,836 body rows + 19 header rows**, with exact JSON payload and raw-line equality against the private staged source.
- Normalized operational slice: **34 master products**, exact payload/provenance equality, source rows 2–35.
- Quarantine: **5 master-product rows**, source rows 36–40, missing brand; not inserted as products.
- Exact-input second import: identical counts and unchanged destination IDs; no duplicates.
- Three enabled immutable provenance triggers confirmed by actual SQL.

Only the master-product allowlist is normalized into an operational table. Other workbook sheets remain raw staging, not imported production, payroll, finance or reporting events. Vanilla PostgreSQL here is not a complete Supabase stack: Auth, REST/RPC transport and Storage are not supplied. The frontend remains on its existing target and does not display these local rows.

Source workbook SHA-256: `6db510f8e3749473d905c86c3e62ac8c903406abde5a7b332d2b883d4a451d5f`.
Pinned staged JSONL SHA-256: `b06141365c66801181050682a412256d52e1d62208ad7b44772c5ae44c615bb9`.

## Target and isolation

- Container: `konveksi-postgres-test`
- Image: `sha256:0cefaabd882e42bcb2a2f3dc56d3ce4770560ba62fd7f197f1a2e008fd5731ab`
- Local endpoint: `127.0.0.1:55432`
- Database/limited role: `konveksi_test`
- Administrator: `konveksi_local_admin` (container-local administration only)
- Owned volume: `konveksi_postgres_test_data`
- Internal network: `konveksi-postgres-test-net`
- Limits: 256 MiB RAM, 256 MiB combined memory/swap, 0.5 CPU, 64 MiB shared memory; restart policy `no`.

The management helper verifies ownership label, exact image, loopback binding, volume, network and resource limits before database access. SQL additionally verifies database/session identity and switches to the restricted role. It never loads application `.env` values. Do not reuse unrelated PostgreSQL/OpenShip resources.

## Host TCP correction (2026-11-11)

The initial running/`pg_isready` checks used the container socket, not the host endpoint. Docker 29.9.2 retained the requested `HostConfig.PortBindings` but reported `NetworkSettings.Ports["5432/tcp"] = null` on this internal-only network; `127.0.0.1:55432` refused connections while the container IP accepted TCP.

To retain internal-network isolation and the existing database container/volume, the owned `konveksi-postgres-test-loopback` relay uses the same pinned image with host networking and BusyBox `nc`, bound **only to 127.0.0.1:55432**. It has a read-only filesystem, no capabilities, no-new-privileges, UID 65534, 16 MiB memory, 0.1 CPU, 32 PID limit and restart policy `no`. Its private `/tcp-relay.sh` mount forwards to the existing container IP `172.19.0.2:5432`. No database credentials are mounted into the relay. The IP must be checked if the database container/network is later recreated.

Host TCP and authenticated SQL through `127.0.0.1:55432` both passed using a temporary host-network client. Counts: 34 masters, 2,855 raw records and 5 quarantine records. Full bounded exact-source verification also passed. The existing role password includes the secret file's trailing newline (PostgreSQL `trim(text)` did not remove it during initialization); verification preserved the exact bytes, without changing or printing credentials. Clients must preserve those bytes; do not silently reset the password.

Private evidence: `host-tcp-verification.json`; private relay script: `tcp-relay.sh`. The relay persists as a Docker container, but does not restart automatically after a host/Docker restart. After checking ownership, use `docker start konveksi-postgres-test-loopback` when needed; stop it alongside the database with `docker stop konveksi-postgres-test-loopback`. The management helper now reports host TCP separately and explicitly does not claim host SQL verification from `status`.

## Guarded commands

Run from the same host/profile; the helper is private and intentionally outside Git:

```sh
python3 /home/ubuntu/.hermes/profiles/zippy/local-postgres/manage.py status
python3 /home/ubuntu/.hermes/profiles/zippy/local-postgres/manage.py verify
# Exact-source idempotent replay; fails if saved contents differ:
python3 /home/ubuntu/.hermes/profiles/zippy/local-postgres/manage.py import
# Only if initialization was interrupted on this existing owned container:
python3 /home/ubuntu/.hermes/profiles/zippy/local-postgres/manage.py recover
```

Do not rerun `setup` on these resources, recreate/remove the container or volume, or reset data. Recovery does not delete existing objects. Start/stop commands in the helper preserve the volume, but neither was needed for this recovery.

## Recovery issues and resource evidence

1. The bind-mounted test password initially belonged to host UID 1000 with mode 0600, while PostgreSQL runs as container UID 70. Server-side `pg_read_file` therefore failed; the transaction rolled back. Ownership of **only the existing test-password file** was changed to UID/GID 70, retaining mode 0600 inside the private 0700 directory. No credential content was read or printed. The server then initialized the restricted role using its mounted secret.
2. The first import transaction committed, but an unbounded JSON aggregation during verification exceeded the 256 MiB memory limit and disconnected the verifier. The database recovered; no container recreation was performed. Verification now retrieves raw records in pages of 25 instead of aggregating all raw text/payloads at once. Complete equality verification and the second import both subsequently passed. Docker's historical `OOMKilled` flag remains true and is not evidence of a clean memory history.
3. Final actual SQL confirmed all counts/identity/triggers; the running container used 39.32 MiB / 256 MiB and 0.01% CPU at the captured sample. These are point-in-time measurements, not a sustained-load guarantee.

## Private evidence

Under `/home/ubuntu/.hermes/profiles/zippy/local-postgres/` (private directory; evidence files mode 0600):

- `recovery-evidence.json`: missing-before/restricted-after initialization proof.
- `verification.json`: counts, per-sheet classification, destination IDs and equality result.
- `replay-evidence.json`: second-import unchanged-ID/count assertions.
- `health-evidence.json`: exact SQL identity/counts/triggers and container resource sample.
- `readback-private.json`: complete raw and normalized database readback. **Contains private source data; do not publish or commit it.**
- `manage.py`: guarded local helper with recovery and bounded readback.

Credential files remain private and must not be copied into commands, chat, repository files or browser bundles. Summary evidence does not include raw personal/business values. The coordinating agent owns the `project.md` progress update.
