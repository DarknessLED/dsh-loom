"""Extra cases for t8_debug: cart-level tier, both suites green."""
import unittest

from models import Line
from pricing import line_net_cents
from totals import subtotal_cents, tax_cents, total_cents


def L(sku, qty, unit):
    return Line(sku=sku, qty=qty, unit_cents=unit)


class TestCartTiers(unittest.TestCase):
    def test_just_below_first_tier(self):
        lines = [L("a", 1, 4_99), L("b", 1, 5_00)]
        self.assertEqual(subtotal_cents(lines), 9_99)

    def test_exactly_ten(self):
        lines = [L("a", 1, 5_00), L("b", 1, 5_00)]
        self.assertEqual(subtotal_cents(lines), 10_00 - 20)

    def test_exactly_hundred(self):
        lines = [L("a", 2, 50_00)]
        self.assertEqual(subtotal_cents(lines), 100_00 - 10_00)

    def test_large_cart(self):
        lines = [L("a", 10, 12_34)]
        self.assertEqual(subtotal_cents(lines), 123_40 - 12_34)

    def test_many_small_lines(self):
        lines = [L("a", 1, 1_00) for _ in range(50)]
        self.assertEqual(subtotal_cents(lines), 50_00 - 2_50)


class TestTaxAndTotal(unittest.TestCase):
    def test_tax_empty(self):
        self.assertEqual(tax_cents([]), 0)

    def test_tax_small(self):
        # 1.00 - 0% = 100c, 8% of 100c = 8c
        self.assertEqual(tax_cents([L("a", 1, 1_00)]), 8)

    def test_total_exact(self):
        lines = [L("a", 1, 25_00), L("b", 1, 25_00)]
        self.assertEqual(total_cents(lines), (50_00 - 2_50) + 3_80)

    def test_line_net_uses_cart_percent_or_own(self):
        # a lone line keeps its own tier
        self.assertEqual(line_net_cents(L("a", 1, 60_00)), 57_00)
