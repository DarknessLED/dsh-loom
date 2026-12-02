"""Extra cases for t6_regression: report fixed AND core's contract untouched."""
import unittest

from cache import Cache
from core import normalize_key
from report import label_for


class TestCoreContract(unittest.TestCase):
    def test_normalize_key_is_unchanged(self):
        self.assertEqual(normalize_key("Total Revenue"), "total_revenue")
        self.assertEqual(normalize_key("a -- b"), "a_b")
        self.assertEqual(normalize_key("  x  "), "x")

    def test_cache_still_works(self):
        c = Cache()
        c.put("Total Revenue", 1)
        self.assertEqual(c.get("total_revenue"), 1)


class TestLabels(unittest.TestCase):
    def test_multiple_spaces(self):
        self.assertEqual(label_for("gross   margin"), "Gross Margin")

    def test_underscores_and_punct(self):
        self.assertEqual(label_for("net_income (usd)"), "Net Income Usd")

    def test_empty(self):
        self.assertEqual(label_for(""), "")

    def test_single_letter_words(self):
        self.assertEqual(label_for("a b c"), "A B C")
