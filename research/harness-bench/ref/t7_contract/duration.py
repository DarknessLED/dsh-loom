"""Human-readable duration formatting."""

_UNITS = ((86400, "d", "day"), (3600, "h", "hour"), (60, "m", "minute"), (1, "s", "second"))


def humanise(seconds, style="short"):
    if seconds < 0:
        raise ValueError("seconds must not be negative")
    if style not in ("short", "long"):
        raise ValueError("unknown style: %r" % (style,))
    for size, short, long_ in _UNITS:
        if seconds >= size:
            count = int(seconds // size)
            break
    else:
        count = 0
        short, long_ = "s", "second"
    if style == "short":
        return "%d%s" % (count, short)
    if count == 1:
        return "1 " + long_
    return "%d %ss" % (count, long_)
