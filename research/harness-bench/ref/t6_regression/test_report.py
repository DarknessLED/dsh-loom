import unittest

from report import label_for


class TestLabelFor(unittest.TestCase):
    def test_single_word(self):
        self.assertEqual(label_for("revenue"), "Revenue")

    def test_two_words(self):
        self.assertEqual(label_for("gross margin"), "Gross Margin")

    def test_separators_collapse(self):
        self.assertEqual(label_for("net -- income"), "Net Income")

    def test_leading_trailing(self):
        self.assertEqual(label_for("  total  "), "Total")

    def test_mixed_case_input(self):
        self.assertEqual(label_for("q1 REVENUE"), "Q1 Revenue")


if __name__ == "__main__":
    unittest.main()
