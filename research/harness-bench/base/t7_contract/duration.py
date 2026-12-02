"""Human-readable duration formatting.

`humanise` is used by TWO call sites with different requirements, both of which
are covered by the test suite in test_duration.py.  Implement it once.
"""


def humanise(seconds, style="short"):
    """Format `seconds` for display.

    style="short"  -> compact form:  "45s", "2m", "3h", "2d"
    style="long"   -> spelled out:  "45 seconds", "2 minutes", "3 hours", "2 days"

    Rules (both styles):
    - Only whole units are shown; the value is floored to the largest unit that
      fits (never rounded up).
    - Less than 60 seconds -> seconds.  Less than 3600 -> minutes.  Less than
      86400 -> hours.  Otherwise days.
    - A count of exactly 1 uses the singular form in style="long"
      ("1 minute", not "1 minutes"); style="short" is unsingular ("1m").
    - Negative input raises ValueError.
    - An unknown style raises ValueError.
    """
    raise NotImplementedError
