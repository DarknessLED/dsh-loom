"""Pricing, in cents.  The discount tier is chosen once for the whole cart."""

from models import Line

TIERS = ((100_00, 10), (50_00, 5), (10_00, 2))


def line_subtotal(line: Line) -> int:
    return line.qty * line.unit_cents


def cart_subtotal_cents(lines) -> int:
    return sum(line_subtotal(line) for line in lines)


def cart_discount_percent(lines) -> int:
    base = cart_subtotal_cents(lines)
    for threshold, percent in TIERS:
        if base >= threshold:
            return percent
    return 0


def discount_cents(lines) -> int:
    return cart_subtotal_cents(lines) * cart_discount_percent(lines) // 100


def line_net_cents(line: Line, percent=None) -> int:
    base = line_subtotal(line)
    if percent is None:
        percent = cart_discount_percent([line])
    return base - base * percent // 100
