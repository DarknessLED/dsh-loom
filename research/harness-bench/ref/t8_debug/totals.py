"""Order totals: cart-level discount, then tax."""

from pricing import cart_discount_percent, cart_subtotal_cents

TAX_PERCENT = 8


def subtotal_cents(lines) -> int:
    base = cart_subtotal_cents(lines)
    return base - base * cart_discount_percent(lines) // 100


def tax_cents(lines) -> int:
    return subtotal_cents(lines) * TAX_PERCENT // 100


def total_cents(lines) -> int:
    return subtotal_cents(lines) + tax_cents(lines)
