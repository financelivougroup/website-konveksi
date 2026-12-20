# Tencent Konveksi host jobs

From `deploy/ops` on Ubuntu, after confirming the host, Docker socket access as root, container identity, available space and absence of conflicting units/paths. Fresh installation only. The backup directory must be dedicated to this job. Never serve it or put it inside a release.

```sh
set -e
systemd-analyze verify konveksi-{backup,disk}.{service,timer}
sudo mkdir -m 0700 /var/backups/konveksi-postgres
sudo install -d -m 0755 /usr/local/lib/konveksi
sudo install -m 0644 konveksi_ops.py /usr/local/lib/konveksi/
sudo install -m 0644 konveksi-{backup,disk}.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start konveksi-disk.service
sudo systemctl start konveksi-backup.service
sudo journalctl -u konveksi-backup.service -u konveksi-disk.service -n 20 --no-pager
sudo ls -lh /var/backups/konveksi-postgres
sudo systemctl enable --now konveksi-{disk,backup}.timer
systemctl list-timers 'konveksi-*'
```

Backup runs at 19:15 UTC daily with missed-run catchup. Root is required for Docker and the private directory. No supplied credentials. The archive contains sensitive data and is **not encrypted**. `pg_restore` lists then renders the full dump to `/dev/null`, never applying SQL. This is not a restore rehearsal. Only the postgres database is included, not global roles, media or configuration. Arrange encrypted off-host copies and isolated restore drills separately.

Keep three verified archives; allow space for a fourth during rotation. The job checks root and destination before starting and before each MiB written, reserving 2 GiB (not a quota against concurrent writers). Failure never triggers retention. Inspect hidden partials manually after abrupt shutdowns. Disk service checks both paths every 15 minutes and fails below 3 GiB; route systemd failures to external alerts separately. No automated disk cleanup.

Local checks: `python3 -B test_ops.py`, `python3 -IB konveksi_ops.py backup --dry-run`, `python3 -IB konveksi_ops.py disk --dry-run`. Dry runs check root only when the destination is absent. Disable scheduling without deleting backups: `sudo systemctl disable --now konveksi-{disk,backup}.timer`.
