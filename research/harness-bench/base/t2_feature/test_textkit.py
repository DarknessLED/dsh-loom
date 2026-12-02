import unittest

from textkit import normalize, truncate_words


class TestNormalize(unittest.TestCase):
    def test_collapses_and_strips(self):
        self.assertEqual(normalize("  a\t\tb\n c  "), "a b c")


class TestTruncateWords(unittest.TestCase):
    def test_shorter_than_n_is_unchanged(self):
        self.assertEqual(truncate_words("one two", 5), "one two")

    def test_exactly_n_has_no_ellipsis(self):
        self.assertEqual(truncate_words("one two three", 3), "one two three")

    def test_longer_than_n_gets_ellipsis(self):
        self.assertEqual(truncate_words("one two three four", 2), "one two\u2026")

    def test_exactly_n_has_no_ellipsis_with_punctuation(self):
        self.assertEqual(truncate_words("Hello, world!", 2), "Hello, world!")

    def test_punctuation_attaches_to_word(self):
        self.assertEqual(truncate_words("Hello, world! Again.", 2), "Hello, world!\u2026")

    def test_zero_words(self):
        self.assertEqual(truncate_words("anything at all", 0), "")

    def test_negative_raises(self):
        with self.assertRaises(ValueError):
            truncate_words("anything", -1)

    def test_whitespace_only(self):
        self.assertEqual(truncate_words("   \n\t ", 3), "")

    def test_collapses_whitespace_before_truncating(self):
        self.assertEqual(truncate_words("a\n\tb   c d", 3), "a b c\u2026")


if __name__ == "__main__":
    unittest.main()
