"""Report labels built from lookup keys."""

from core import normalize_key


def label_for(heading):
    """Human-facing label for a section heading.

    Spec: the label is the heading in Title Case -- every word capitalised,
    words joined by a single space.  A word is a run of alphanumerics; any
    non-alphanumeric run between words collapses to one space.  Leading and
    trailing separators are dropped.
    """
    return normalize_key(heading)
