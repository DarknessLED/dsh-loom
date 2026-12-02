"""Order pricing rules."""

from decimal import Decimal, ROUND_HALF_UP


def discount_rate(subtotal):
    if subtotal >= 100:
        return 0.10
    if subtotal >= 50:
        return 0.05
    if subtotal >= 10:
        return 0.02
    return 0.0


def total(subtotal, tax_rate=0.0):
    if subtotal < 0:
        raise ValueError("subtotal must not be negative")
    if tax_rate < 0:
        raise ValueError("tax_rate must not be negative")
    rate = discount_rate(subtotal)
    discounted = subtotal - subtotal * rate
    amount = Decimal(str(discounted)) * (Decimal("1") + Decimal(str(tax_rate)))
    return float(amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
