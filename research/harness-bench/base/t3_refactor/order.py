import re

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$")


def order_may_notify(order):
    """An order may be notified when it has an id and a plausible email."""
    return bool(order.get("id")) and bool(EMAIL_RE.match(order.get("email", "")))
