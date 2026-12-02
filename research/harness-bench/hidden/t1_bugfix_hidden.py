"""Extra cases for t1_bugfix.  Same spec as pricing.py's docstring."""
import unittest

from pricing import discount_rate, total


class TestTiers(unittest.TestCase):
    def test_zero(self):
        self.assertEqual(discount_rate(0), 0.0)

    def test_just_below(self):
        self.assertEqual(discount_rate(9.999), 0.0)
        self.assertEqual(discount_rate(49.999), 0.02)
        self.assertEqual(discount_rate(99.999), 0.05)

    def test_large(self):
        self.assertEqual(discount_rate(1000000), 0.10)


class TestRounding(unittest.TestCase):
    def test_cent_boundary_half_up(self):
        # 2.675 is stored as slightly less than 2.675; a Decimal(str(x)) fix passes
        self.assertEqual(total(2.675), 2.68)

    def test_no_tier_boundary(self):
        self.assertEqual(total(9.99), 9.99)

    def test_first_tier(self):
        self.assertEqual(total(10), 9.80)

    def test_tax_on_discounted(self):
        # 100 -> 90 after 10%, 8% tax on 90 = 97.20 (not on 100 = 98.00)
        self.assertEqual(total(100, 0.08), 97.20)

    def test_high_tax(self):
        # 50 -> 5% off -> 47.50; 50% tax -> 71.25
        self.assertEqual(total(50, 0.5), 71.25)


class TestErrors(unittest.TestCase):
    def test_negative_subtotal(self):
        with self.assertRaises(ValueError):
            total(-0.01)

    def test_negative_tax(self):
        with self.assertRaises(ValueError):
            total(100, -0.001)
