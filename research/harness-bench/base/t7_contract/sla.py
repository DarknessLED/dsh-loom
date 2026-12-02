"""SLA thresholds rendered for a status page (uses short style)."""

from duration import humanise


def threshold_text(seconds):
    return "SLA " + humanise(seconds, "short")
