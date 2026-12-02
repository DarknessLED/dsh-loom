"""Small text helpers.  `truncate_words` is not written yet -- implement it.

Spec for truncate_words(text, n):

1. Collapse every run of whitespace (spaces, tabs, newlines) to a single space
   and strip leading/trailing whitespace first.
2. Return the first `n` words of that collapsed string.
3. If the collapsed string has more than `n` words, append "…" (U+2026, a single
   ellipsis character, no leading space).  If it has `n` words or fewer, return
   it unchanged with no ellipsis.
4. Punctuation stays attached to its word and is not counted as its own word.
5. n == 0 returns "" (empty string, no ellipsis).  n < 0 raises ValueError.
6. An empty or whitespace-only text returns "".
"""

import re

_WS = re.compile(r"\s+")


def normalize(text):
    """Collapse whitespace runs to one space and strip both ends."""
    return _WS.sub(" ", text).strip()


def truncate_words(text, n):
    if n < 0:
        raise ValueError("n must not be negative")
    words = normalize(text).split(" ") if normalize(text) else []
    if n == 0:
        return ""
    head = words[:n]
    out = " ".join(head)
    return out + "\u2026" if len(words) > n else out
