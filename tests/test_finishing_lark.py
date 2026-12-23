"""Unit tests for the Lark bot transport; no real messages are sent."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import unittest
from unittest import mock

SPEC = importlib.util.spec_from_file_location(
    "finishing_lark", Path(__file__).resolve().parents[1] / "scripts/finishing_lark.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

OPEN_ID = "ou_0123456789abcdef0123456789abcdef"
KEY = "finishing:event-123"
TEXT = "Order ready\n-- second line"


def completed(returncode=0, stdout=None, stderr=""):
    if stdout is None:
        stdout = json.dumps({"ok": True, "identity": "bot", "data": {"message_id": "om_abc123"}})
    return subprocess.CompletedProcess(args=[], returncode=returncode, stdout=stdout, stderr=stderr)


class SendTests(unittest.TestCase):
    def test_sends_with_exact_flags_and_returns_message_id(self):
        with mock.patch.object(MODULE.subprocess, "run", return_value=completed()) as run:
            message_id = MODULE.send(OPEN_ID, KEY, TEXT)
        self.assertEqual(message_id, "om_abc123")
        run.assert_called_once()
        argv = run.call_args.args[0]
        self.assertEqual(argv[:5], ["lark-cli", "im", "+messages-send", "--as", "bot"])
        self.assertEqual(argv[argv.index("--user-id") + 1], OPEN_ID)
        self.assertIn("--text=" + TEXT, argv)
        self.assertEqual(argv[argv.index("--idempotency-key") + 1], KEY)
        self.assertEqual(argv[argv.index("--format") + 1], "json")
        self.assertNotIn("--dry-run", argv)
        self.assertNotIn("--markdown", argv)
        self.assertNotIn("--content", argv)
        self.assertNotIn("--chat-id", argv)
        kwargs = run.call_args.kwargs
        self.assertFalse(kwargs.get("shell", False))
        self.assertTrue(kwargs["capture_output"])
        self.assertTrue(kwargs["text"])
        self.assertEqual(kwargs["timeout"], MODULE.TIMEOUT_SECONDS)
        self.assertIs(kwargs["stdin"], subprocess.DEVNULL)
        self.assertEqual(kwargs["errors"], "strict")

    def test_message_text_is_one_argv_value(self):
        text = "--idempotency-key --as user; $(touch /tmp/nope)\nquote ' and \""
        with mock.patch.object(MODULE.subprocess, "run", return_value=completed()) as run:
            MODULE.send(OPEN_ID, KEY, text)
        argv = run.call_args.args[0]
        self.assertEqual(argv.count("--text=" + text), 1)
        self.assertEqual(argv.count("--user-id"), 1)
        self.assertEqual(argv.count("--idempotency-key"), 1)
        self.assertEqual(argv.count("--as"), 1)

    def test_accepts_success_envelope_with_extra_fields(self):
        stdout = json.dumps({"ok": True, "identity": "bot", "data": {"message_id": "om_abc-123_x", "chat_id": "oc_x"}})
        with mock.patch.object(MODULE.subprocess, "run", return_value=completed(stdout=stdout)):
            self.assertEqual(MODULE.send(OPEN_ID, KEY, TEXT), "om_abc-123_x")

    def test_nonzero_exit_fails_closed_without_retry(self):
        stderr = json.dumps({"ok": False, "error": {"code": 99991663, "message": "tenant token invalid"}})
        with mock.patch.object(MODULE.subprocess, "run", return_value=completed(1, stdout="", stderr=stderr)) as run:
            with self.assertRaisesRegex(MODULE.LarkSendError, "exited 1.*tenant token invalid"):
                MODULE.send(OPEN_ID, KEY, TEXT)
        run.assert_called_once()

    def test_missing_message_id_fails_closed(self):
        cases = [
            {"ok": True, "identity": "bot", "data": {}},
            {"ok": True, "identity": "bot", "data": {"message_id": ""}},
            {"ok": True, "identity": "bot", "data": {"message_id": "not-a-message"}},
            {"ok": True, "identity": "bot", "data": {"message_id": 7}},
            {"ok": True, "identity": "bot", "data": None},
            {"ok": True, "identity": "bot"},
        ]
        for payload in cases:
            with self.subTest(payload=payload):
                with mock.patch.object(MODULE.subprocess, "run", return_value=completed(stdout=json.dumps(payload))):
                    with self.assertRaisesRegex(MODULE.LarkSendError, "no valid message_id"):
                        MODULE.send(OPEN_ID, KEY, TEXT)

    def test_non_success_dry_run_and_wrong_identity_fail_closed(self):
        cases = [
            ({"ok": False, "identity": "bot", "data": {"message_id": "om_abc"}}, "did not report success"),
            ({"ok": "true", "identity": "bot", "data": {"message_id": "om_abc"}}, "did not report success"),
            ({"ok": True, "identity": "user", "data": {"message_id": "om_abc"}}, "not sent as the bot"),
            ({"ok": True, "identity": "bot", "dry_run": True, "data": {"message_id": "om_abc"}}, "dry-run response"),
        ]
        for payload, pattern in cases:
            with self.subTest(payload=payload):
                with mock.patch.object(MODULE.subprocess, "run", return_value=completed(stdout=json.dumps(payload))):
                    with self.assertRaisesRegex(MODULE.LarkSendError, pattern):
                        MODULE.send(OPEN_ID, KEY, TEXT)

    def test_invalid_json_and_empty_output_fail_closed(self):
        for stdout in ("", "not json", "[]", "null", json.dumps("om_abc")):
            with self.subTest(stdout=stdout):
                with mock.patch.object(MODULE.subprocess, "run", return_value=completed(stdout=stdout)):
                    with self.assertRaises(MODULE.LarkSendError):
                        MODULE.send(OPEN_ID, KEY, TEXT)

    def test_timeout_and_missing_binary_fail_closed(self):
        with mock.patch.object(MODULE.subprocess, "run", side_effect=subprocess.TimeoutExpired([], 30)):
            with self.assertRaisesRegex(MODULE.LarkSendError, "timed out"):
                MODULE.send(OPEN_ID, KEY, TEXT)
        with mock.patch.object(MODULE.subprocess, "run", side_effect=FileNotFoundError("lark-cli")):
            with self.assertRaisesRegex(MODULE.LarkSendError, "could not execute"):
                MODULE.send(OPEN_ID, KEY, TEXT)

    def test_rejects_unsafe_open_ids_before_spawning(self):
        values = [
            "", "oc_chat", "ou_", "ou_abc def", "ou_abc\n", " ou_abc", "ou_abc--as=user",
            "ou_abc;rm -rf /", "OU_abc", "ou_é", None, 123,
        ]
        for value in values:
            with self.subTest(value=value):
                with mock.patch.object(MODULE.subprocess, "run") as run:
                    with self.assertRaises(ValueError):
                        MODULE.send(value, KEY, TEXT)
                run.assert_not_called()

    def test_rejects_unsafe_idempotency_keys_before_spawning(self):
        values = [
            "", "-x", "--as", "key with space", "key\n", "x" * 51,
            "key/slash", "key,comma", "kunci_é", None, 123,
        ]
        for value in values:
            with self.subTest(value=value):
                with mock.patch.object(MODULE.subprocess, "run") as run:
                    with self.assertRaises(ValueError):
                        MODULE.send(OPEN_ID, value, TEXT)
                run.assert_not_called()

    def test_rejects_empty_or_nul_text_before_spawning(self):
        for value in ("", "   ", "\n\t", "ok\x00bad", None, 123, b"bytes"):
            with self.subTest(value=value):
                with mock.patch.object(MODULE.subprocess, "run") as run:
                    with self.assertRaises(ValueError):
                        MODULE.send(OPEN_ID, KEY, value)
                run.assert_not_called()

    def test_accepts_max_length_key_and_multiline_text(self):
        key = "k" * 50
        with mock.patch.object(MODULE.subprocess, "run", return_value=completed()) as run:
            self.assertEqual(MODULE.send(OPEN_ID, key, "line 1\nline 2\n  indented"), "om_abc123")
        self.assertEqual(run.call_args.args[0][run.call_args.args[0].index("--idempotency-key") + 1], key)


@unittest.skipUnless(shutil.which(MODULE.CLI), "lark-cli is not installed")
class CliDryRunTests(unittest.TestCase):
    def test_real_cli_accepts_transport_flags_in_dry_run_only(self):
        argv = MODULE._command(OPEN_ID, KEY, "-- leading dash\nsecond line", dry_run=True)
        result = subprocess.run(argv, capture_output=True, text=True, timeout=MODULE.TIMEOUT_SECONDS, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(result.stdout)
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["dry_run"])
        request = payload["data"]["api"][0]
        self.assertEqual(request["method"], "POST")
        self.assertEqual(request["params"], {"receive_id_type": "open_id"})
        self.assertEqual(request["body"]["receive_id"], OPEN_ID)
        self.assertEqual(request["body"]["uuid"], KEY)
        self.assertEqual(request["body"]["msg_type"], "text")
        self.assertEqual(json.loads(request["body"]["content"]), {"text": "-- leading dash\nsecond line"})


if __name__ == "__main__":
    unittest.main()
