"""Private local PostgreSQL archives and disk checks for Tencent Ubuntu."""
import argparse
import fcntl
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

DEST = Path('/var/backups/konveksi-postgres')
ROOT = Path('/')
DB = 'openship-konveksi-supabase-db'
EXEC = ['/usr/bin/docker', 'exec']
MIB = 1024 ** 2
RESERVE = 2048 * MIB
WARN = 3072 * MIB
KEEP = 3
NAME = re.compile(r'konveksi-pg-[0-9]{8}T[0-9]{12}Z\.dump')


def space(path):
    return shutil.disk_usage(path).free


def monitor(paths):
    ok = True
    for path in paths:
        available = space(path)
        level = 'CRITICAL' if available <= RESERVE else 'WARNING' if available < WARN else 'OK'
        print(f'{level} {path}: {available // MIB} MiB available')
        ok = ok and level == 'OK'
    return ok


def guard(chunk=0):
    if space(DEST) <= RESERVE + chunk or space(ROOT) <= RESERVE:
        raise RuntimeError('backup stopped: preserve 2048 MiB free on root and backup volume')


def archive(file):
    cmd = EXEC + [DB, 'pg_dump', '-U', 'supabase_admin', '-d', 'postgres', '-Fc']
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        try:
            assert proc.stdout is not None
            while block := proc.stdout.read(MIB):
                guard(len(block))
                file.write(block)
            if proc.wait() or not file.tell():
                raise RuntimeError('pg_dump failed or empty')
        except BaseException:
            if proc.poll() is None:
                proc.kill()
            raise
    file.flush()
    os.fsync(file.fileno())
    # Render the complete archive without connecting to PostgreSQL or logging SQL.
    for option in ('--list', '--file=/dev/null'):
        file.seek(0)
        subprocess.run(EXEC + ['-i', DB, 'pg_restore', '--exit-on-error', option],
                       stdin=file, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)


def rotate(current):
    previous = []
    for path in DEST.iterdir():
        if path != current and NAME.fullmatch(path.name) and path.name < current.name:
            info = path.lstat()
            if (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                    and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600):
                previous.append(path)
    for path in sorted(previous, reverse=True)[KEEP - 1:]:
        path.unlink()


def backup():
    info = DEST.lstat()
    if (DEST.resolve() != DEST or not stat.S_ISDIR(info.st_mode)
            or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700):
        raise RuntimeError('expected private 0700 backup directory owned by service user')
    directory = os.open(DEST, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        guard()
        with tempfile.NamedTemporaryFile(dir=DEST, prefix='.partial-', delete=False) as file:
            temp = Path(file.name)
            try:
                archive(file)
                guard()
                current = DEST / datetime.now(timezone.utc).strftime('konveksi-pg-%Y%m%dT%H%M%S%fZ.dump')
                os.link(temp, current)  # atomic publication, never overwrite
            finally:
                temp.unlink()
        os.fsync(directory)
        rotate(current)
        print(f'Archive verified: {current.name} ({current.stat().st_size} bytes)')
    finally:
        os.close(directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['backup', 'disk'])
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    if args.dry_run:
        print(f'Dry run: {args.action}; target={DEST}, keep={KEEP}; no Docker or writes')
        return 0 if monitor([ROOT, DEST] if DEST.is_dir() else [ROOT]) else 1
    if args.action == 'disk':
        return 0 if monitor([ROOT, DEST]) else 1
    if os.geteuid() != 0:
        raise RuntimeError('run backup via systemd')
    os.umask(0o077)
    backup()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f'Konveksi ops failure: {error}')
