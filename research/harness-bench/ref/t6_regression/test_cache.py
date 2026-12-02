import unittest

from cache import Cache


class TestCache(unittest.TestCase):
    def test_keys_normalise(self):
        c = Cache()
        c.put("Total Revenue", 1)
        self.assertEqual(c.get("total_revenue"), 1)

    def test_separator_runs_collapse(self):
        c = Cache()
        c.put("a -- b", 2)
        self.assertEqual(c.get("a_b"), 2)

    def test_distinct_keys_stay_distinct(self):
        c = Cache()
        c.put("a b", 1)
        c.put("a-b", 2)
        self.assertEqual(len(c), 1)
        self.assertEqual(c.get("a b"), 2)


if __name__ == "__main__":
    unittest.main()
