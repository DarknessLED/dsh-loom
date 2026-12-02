"""Shared helpers used by cache.py and report.py."""

import re

_SEP = re.compile(r"[^a-zA-Z0-9]+")


def normalize_key(key):
    """Canonical form of a lookup key.

    ONLY the cache layer depends on the exact form of this value (it is used as
    a storage key), so this function's contract is fixed: lowercase, runs of
    non-alphanumerics collapsed to a single underscore, no leading/trailing
    underscore.  Do not change it.
    """
    return _SEP.sub("_", key.strip().lower()).strip("_")
