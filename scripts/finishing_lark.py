#!/usr/bin/env python3
"""Lark bot transport for finishing notifications; stdlib only.

send(open_id, key, text) sends one plain-text direct message as the bot and
returns the Lark message_id. Inputs are validated before spawning, lark-cli is
invoked with an argv list (no shell), and every uncertain outcome fails closed:
non-zero exit, timeout, invalid/non-JSON output, non-bot identity, dry-run
response, or a missing/malformed message_id raises LarkSendError. There are no
automatic retries; callers may safely retry with the same key and text.
"""

from __future__ import annotations

import json
import re
import subprocess

CLI = "lark-cli"
TIMEOUT_SECONDS = 30
OPEN_ID = re.compile(r"ou_[0-9A-Za-z]{1,64}")
IDEMPOTENCY_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:@-]{0,49}")
MESSAGE_ID = re.compile(r"om_[0-9A-Za-z_-]{1,128}")


class LarkSendError(RuntimeError):
    """Delivery failed or its outcome is unknown; no message_id is available."""


def _validate(open_id, key, text):
    if not isinstance(open_id, str) or not OPEN_ID.fullmatch(open_id):
        raise ValueError("open_id must be a Lark user open_id (ou_...)")
    if not isinstance(key, str) or not IDEMPOTENCY_KEY.fullmatch(key):
        raise ValueError(
            "idempotency key must be 1-50 characters of letters, digits, '.', '_', ':', '@' or '-', starting alphanumeric"
        )
    if not isinstance(text, str) or not text.strip():
        raise ValueError("text must be a non-empty string")
    if "\x00" in text:
        raise ValueError("text must not contain NUL")


def _command(open_id, key, text, *, dry_run=False):
    # --text=VALUE keeps message content (including a leading '-') a value, not a flag.
    argv = [
        CLI,
        "im",
        "+messages-send",
        "--as",
        "bot",
        "--user-id",
        open_id,
        "--text=" + text,
        "--idempotency-key",
        key,
        "--format",
        "json",
    ]
    if dry_run:
        argv.append("--dry-run")
    return argv


def _error_detail(stderr):
    text = (stderr or "").strip()
    try:
        payload = json.loads(text)
    except (TypeError, ValueError):
        return text[:300]
    error = payload.get("error") if isinstance(payload, dict) else None
    if isinstance(error, dict):
        message = error.get("message") or error.get("type")
        code = error.get("code")
        if message:
            return f"{message} (code {code})" if code is not None else str(message)
    return text[:300]


def send(open_id: str, key: str, text: str) -> str:
    """Send plain text to one user as the bot and return the message_id."""
    _validate(open_id, key, text)
    argv = _command(open_id, key, text)
    try:
        result = subprocess.run(
            argv,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="strict",
            stdin=subprocess.DEVNULL,
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise LarkSendError(
            "lark-cli timed out; delivery is unknown, retry with the same idempotency key"
        ) from error
    except OSError as error:
        raise LarkSendError(f"could not execute {CLI}: {error}") from error

    if result.returncode != 0:
        detail = _error_detail(result.stderr)
        raise LarkSendError(f"lark-cli exited {result.returncode}" + (f": {detail}" if detail else ""))

    try:
        payload = json.loads(result.stdout or "")
    except (TypeError, ValueError) as error:
        raise LarkSendError("lark-cli returned non-JSON output") from error
    if not isinstance(payload, dict) or payload.get("ok") is not True:
        raise LarkSendError("lark-cli did not report success")
    if payload.get("identity") != "bot":
        raise LarkSendError("lark-cli response was not sent as the bot")
    if payload.get("dry_run") is True:
        raise LarkSendError("lark-cli returned a dry-run response; nothing was sent")
    data = payload.get("data")
    message_id = data.get("message_id") if isinstance(data, dict) else None
    if not isinstance(message_id, str) or not MESSAGE_ID.fullmatch(message_id):
        raise LarkSendError("lark-cli response has no valid message_id")
    return message_id
