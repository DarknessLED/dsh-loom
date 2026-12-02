"""Report labels built from lookup keys."""

import re

_WORD = re.compile(r"[a-zA-Z0-9]+")


def label_for(heading):
    return " ".join(w.capitalize() for w in _WORD.findall(heading))
