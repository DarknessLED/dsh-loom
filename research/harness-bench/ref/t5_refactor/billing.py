from notify import notify_when


def billing_notifies(customer):
    return notify_when(
        customer.get("address", ""),
        confirmed_only=True,
        confirmed=bool(customer.get("address_confirmed", False)),
    )
