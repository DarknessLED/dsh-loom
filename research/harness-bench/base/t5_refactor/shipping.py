

def shipping_notifies(order):
    address = order.get("address", "")
    if not address:
        return False
    return "@" in address
