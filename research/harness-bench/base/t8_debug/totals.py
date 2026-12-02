"""Order totals: sums the lines, then applies tax."""

from pricing import line_net_cents

TAX_PERCENT = 8


def subtotal_cents(lines) -> int:
    return sum(line_net_cents(line) for line in lines)


def tax_cents(lines) -> int:
    return subtotal_cents(lines) * TAX_PERCENT // 100


def total_cents(lines) -> int:
    return subtotal_cents(lines) + tax_cents(lines)
