"""Ticket age rendered for the detail pane (uses long style)."""

from duration import humanise


def age_text(seconds):
    return "open for " + humanise(seconds, style="long")
