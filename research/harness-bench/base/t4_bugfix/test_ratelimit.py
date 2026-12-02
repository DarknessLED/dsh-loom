import unittest

from ratelimit import Bucket


class TestBasics(unittest.TestCase):
    def test_starts_full(self):
        b = Bucket(10, 1.0)
        self.assertTrue(b.take(10, 0.0))

    def test_empty_bucket_blocks(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertFalse(b.take(1, 0.0))

    def test_refill(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertTrue(b.take(5, 5.0))

    def test_capacity_cap(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        b.take(10, 1000.0)
        self.assertFalse(b.take(1, 1000.0))


class TestEdges(unittest.TestCase):
    def test_zero_always_succeeds(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertTrue(b.take(0, 0.0))

    def test_negative_n(self):
        b = Bucket(10, 1.0)
        with self.assertRaises(ValueError):
            b.take(-1, 0.0)

    def test_backwards_time(self):
        b = Bucket(10, 1.0)
        b.take(1, 10.0)
        with self.assertRaises(ValueError):
            b.take(1, 5.0)


if __name__ == "__main__":
    unittest.main()
