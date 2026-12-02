"""Extra cases for t4_bugfix.  Same spec as ratelimit.py's docstring."""
import unittest

from ratelimit import Bucket


class TestCapacityClamp(unittest.TestCase):
    def test_cap_holds_after_long_idle(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        b.take(10, 10000.0)
        self.assertFalse(b.take(1, 10000.0))

    def test_cap_with_float_rate(self):
        b = Bucket(2, 0.25)
        b.take(2, 0.0)
        b.take(2, 3.0)
        self.assertFalse(b.take(1, 3.0))

    def test_partial_refill_then_exact(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertFalse(b.take(4, 3.0))
        self.assertTrue(b.take(1, 4.0))


class TestBoundaries(unittest.TestCase):
    def test_equal_is_success(self):
        b = Bucket(10, 1.0)
        self.assertTrue(b.take(0, 0.0))
        self.assertTrue(b.take(10, 0.0))

    def test_zero_on_empty_bucket(self):
        b = Bucket(1, 0.0)
        b.take(1, 0.0)
        self.assertTrue(b.take(0, 0.0))

    def test_same_time_twice(self):
        b = Bucket(5, 1.0)
        self.assertTrue(b.take(3, 0.0))
        self.assertTrue(b.take(2, 0.0))

    def test_rate_zero_never_refills(self):
        b = Bucket(3, 0.0)
        b.take(3, 0.0)
        self.assertFalse(b.take(1, 1000000.0))


class TestErrors(unittest.TestCase):
    def test_negative(self):
        b = Bucket(10, 1.0)
        with self.assertRaises(ValueError):
            b.take(-5, 0.0)

    def test_backwards(self):
        b = Bucket(10, 1.0)
        b.take(1, 100.0)
        with self.assertRaises(ValueError):
            b.take(1, 99.9)

    def test_failed_take_keeps_tokens(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertFalse(b.take(20, 5.0))
        self.assertTrue(b.take(6, 6.0))
