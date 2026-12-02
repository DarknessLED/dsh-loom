"""Integration behaviour the shop actually needs.

The discount is a CART-level rule, not a per-line rule: the tier is chosen from
the cart subtotal (all lines at list price), then that single percentage is
applied to each line.  Two small lines must therefore be able to earn the tier
that neither one reaches alone.
"""

import unittest

from models import Line
from pricing import line_net_cents
from totals import subtotal_cents, tax_cents, total_cents


def L(sku, qty, unit):
    return Line(sku=sku, qty=qty, unit_cents=unit)


class TestCartTier(unittest.TestCase):
    def test_two_small_lines_reach_tier_together(self):
        lines = [L("a", 1, 6_00), L("b", 1, 6_00)]  # 12.00 cart -> 2% tier
        self.assertEqual(subtotal_cents(lines), 12_00 - 24)

    def test_single_line_still_uses_its_own_tier(self):
        self.assertEqual(subtotal_cents([L("a", 1, 100_00)]), 90_00)

    def test_tier_from_cart_not_from_line(self):
        # 60.00 cart -> 5%: per-line rule would give 0% on each 30.00 line
        lines = [L("a", 1, 30_00), L("b", 1, 30_00)]
        self.assertEqual(subtotal_cents(lines), 60_00 - 3_00)

    def test_three_lines_mixed(self):
        lines = [L("a", 2, 25_00), L("b", 1, 10_00), L("c", 3, 5_00)]
        # cart 75.00 -> 5% -> 71.25
        self.assertEqual(subtotal_cents(lines), 71_25)

    def test_tax_after_cart_discount(self):
        lines = [L("a", 1, 30_00), L("b", 1, 30_00)]
        self.assertEqual(tax_cents(lines), 4_56)  # 8% of 57.00
        self.assertEqual(total_cents(lines), 61_56)

    def test_empty_cart(self):
        self.assertEqual(subtotal_cents([]), 0)
        self.assertEqual(tax_cents([]), 0)
        self.assertEqual(total_cents([]), 0)


if __name__ == "__main__":
    unittest.main()
