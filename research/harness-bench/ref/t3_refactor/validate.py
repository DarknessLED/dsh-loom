"""Validation helpers."""

import re

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$"
_EMAIL_RE = re.compile(EMAIL_PATTERN)


def is_valid_email(value):
    return bool(_EMAIL_RE.match(value or ""))
