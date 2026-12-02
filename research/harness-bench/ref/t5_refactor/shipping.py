from notify import notify_when


def shipping_notifies(order):
    return notify_when(order.get("address", ""), confirmed_only=False)
