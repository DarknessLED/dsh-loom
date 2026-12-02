"""Unit tests for the individual pieces.  All of these pass already."""

import unittest

from models import Line
from pricing import line_discount_cents, line_net_cents, line_subtotal
from totals import tax_cents, total_cents


def L(sku, qty, unit):
    return Line(sku=sku, qty=qty, unit_cents=unit)


class TestPricing(unittest.TestCase):
    def test_subtotal(self):
        self.assertEqual(line_subtotal(L("a", 3, 100)), 300)

    def test_discount_tier(self):
        self.assertEqual(line_discount_cents(L("a", 1, 100_00)), 10_00)

    def test_net(self):
        self.assertEqual(line_net_cents(L("a", 1, 100_00)), 90_00)

    def test_total_single_line(self):
        self.assertEqual(total_cents([L("a", 1, 100_00)]), 90_00 + 7_20)


class TestTax(unittest.TestCase):
    def test_tax_value(self):
        self.assertEqual(tax_cents([L("a", 1, 100_00)]), 7_20)


if __name__ == "__main__":
    unittest.main()
