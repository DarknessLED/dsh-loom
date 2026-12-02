

def billing_notifies(customer):
    address = customer.get("address", "")
    confirmed = customer.get("address_confirmed", False)
    if not address:
        return False
    if not confirmed:
        return False
    return "@" in address
