"""Extra cases for t2_feature.  Same spec as textkit.py's docstring."""
import unittest

from textkit import truncate_words


class TestEllipsis(unittest.TestCase):
    def test_single_char_ellipsis(self):
        got = truncate_words("a b c d", 2)
        self.assertEqual(got, "a b\u2026")
        self.assertNotIn("...", got)

    def test_no_trailing_space_before_ellipsis(self):
        self.assertFalse(truncate_words("a b c", 1).endswith(" \u2026"))


class TestCounts(unittest.TestCase):
    def test_one_of_one(self):
        self.assertEqual(truncate_words("a", 1), "a")

    def test_one_of_two(self):
        self.assertEqual(truncate_words("a b", 1), "a\u2026")

    def test_five_to_three(self):
        self.assertEqual(truncate_words("a b c d e", 3), "a b c\u2026")

    def test_punctuation_not_a_word(self):
        self.assertEqual(truncate_words("Wait... what? now", 2), "Wait... what?\u2026")


class TestEdges(unittest.TestCase):
    def test_zero(self):
        self.assertEqual(truncate_words("a b", 0), "")

    def test_zero_on_empty(self):
        self.assertEqual(truncate_words("", 0), "")

    def test_negative(self):
        with self.assertRaises(ValueError):
            truncate_words("a", -1)

    def test_whitespace_only(self):
        self.assertEqual(truncate_words("\n\t  ", 2), "")

    def test_newlines_collapse(self):
        self.assertEqual(truncate_words("a\nb\tc  d", 2), "a b\u2026")
