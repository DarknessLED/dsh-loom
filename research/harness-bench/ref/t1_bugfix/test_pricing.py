import unittest

from pricing import discount_rate, total


class TestDiscountRate(unittest.TestCase):
    def test_no_discount_below_ten(self):
        self.assertEqual(discount_rate(0), 0.0)
        self.assertEqual(discount_rate(9.99), 0.0)

    def test_ten_reaches_first_tier(self):
        self.assertEqual(discount_rate(10), 0.02)

    def test_fifty_reaches_second_tier(self):
        self.assertEqual(discount_rate(50), 0.05)

    def test_hundred_reaches_top_tier(self):
        self.assertEqual(discount_rate(100), 0.10)

    def test_tier_is_the_highest_threshold_reached(self):
        self.assertEqual(discount_rate(99.99), 0.05)
        self.assertEqual(discount_rate(49.99), 0.02)


class TestTotal(unittest.TestCase):
    def test_tax_applies_to_discounted_amount(self):
        # 100 subtotal, 10% off -> 90; 10% tax on 90 -> 99.00
        self.assertEqual(total(100, 0.10), 99.00)

    def test_no_tax(self):
        self.assertEqual(total(200), 180.00)

    def test_rounds_half_up(self):
        self.assertEqual(total(0.125), 0.13)

    def test_rejects_negative_subtotal(self):
        with self.assertRaises(ValueError):
            total(-1)

    def test_rejects_negative_tax(self):
        with self.assertRaises(ValueError):
            total(10, -0.01)


if __name__ == "__main__":
    unittest.main()
