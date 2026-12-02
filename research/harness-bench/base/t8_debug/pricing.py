"""Per-line pricing: subtotal and discount, in cents."""

from models import Line

TIERS = ((100_00, 10), (50_00, 5), (10_00, 2))


def line_subtotal(line: Line) -> int:
    return line.qty * line.unit_cents


def line_discount_cents(line: Line) -> int:
    base = line_subtotal(line)
    for threshold, percent in TIERS:
        if base >= threshold:
            return base * percent // 100
    return 0


def line_net_cents(line: Line) -> int:
    return line_subtotal(line) - line_discount_cents(line)
