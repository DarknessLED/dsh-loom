from validate import is_valid_email


def order_may_notify(order):
    """An order may be notified when it has an id and a plausible email."""
    return bool(order.get("id")) and is_valid_email(order.get("email", ""))
