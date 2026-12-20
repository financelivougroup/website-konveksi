"""Offline only. Substitute a Python fixture for Docker and use a disposable directory."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import konveksi_ops as ops

FIXTURE = '''
import sys
args = sys.argv[1:]
db = 'openship-konveksi-supabase-db'
if args == [db, 'pg_dump', '-U', 'supabase_admin', '-d', 'postgres', '-Fc']:
    sys.stdout.buffer.write(b'fixture')
else:
    assert args[:-1] == ['-i', db, 'pg_restore', '--exit-on-error']
    assert args[-1] in ('--list', '--file=/dev/null')
    assert sys.stdin.buffer.read() == b'fixture'
    if args[-1] == '--file=/dev/null':
        sys.exit(STATUS)
'''


class Offline(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dest = Path(tmp.name).resolve()
        for change in (patch.object(ops, 'DEST', self.dest),
                       patch.object(ops, 'EXEC', [sys.executable, '-c', FIXTURE.replace('STATUS', '0')]),
                       patch.object(ops, 'space', return_value=ops.WARN)):
            change.start()
            self.addCleanup(change.stop)

    def test_rotation(self):
        other = self.dest / 'manual.dump'
        other.touch(mode=0o600)
        link = self.dest / 'konveksi-pg-20000101T000000000000Z.dump'
        link.symlink_to(other)
        for _ in range(5):
            ops.backup()
        self.assertTrue(other.exists() and link.is_symlink())
        owned = set(self.dest.iterdir()) - {other, link}
        self.assertEqual(len(owned), 3)
        for archive in owned:
            self.assertEqual(archive.stat().st_mode & 0o777, 0o600)

    def test_failed_verification(self):
        for _ in range(3):
            ops.backup()
        before = set(self.dest.iterdir())
        with patch.object(ops, 'EXEC', [sys.executable, '-c', FIXTURE.replace('STATUS', '1')]):
            with self.assertRaises(ops.subprocess.CalledProcessError):
                ops.backup()
        self.assertEqual(set(self.dest.iterdir()), before)

    def test_low_space(self):
        with patch.object(ops, 'space', return_value=ops.RESERVE):
            self.assertFalse(ops.monitor([self.dest]))
            with self.assertRaises(RuntimeError):
                ops.backup()
        with patch.object(ops, 'space', side_effect=[ops.WARN, ops.WARN, ops.RESERVE]):
            with self.assertRaises(RuntimeError):
                ops.backup()
        self.assertFalse(list(self.dest.iterdir()))

    def test_public_directory(self):
        self.dest.chmod(0o755)
        with self.assertRaises(RuntimeError):
            ops.backup()


if __name__ == '__main__':
    unittest.main()
