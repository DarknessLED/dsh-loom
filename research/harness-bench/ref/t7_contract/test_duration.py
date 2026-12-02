import unittest

import sla
import ticket
from duration import humanise


class TestShort(unittest.TestCase):
    def test_seconds(self):
        self.assertEqual(humanise(45), "45s")

    def test_minutes(self):
        self.assertEqual(humanise(120), "2m")

    def test_hours(self):
        self.assertEqual(humanise(10800), "3h")

    def test_days(self):
        self.assertEqual(humanise(172800), "2d")


class TestLong(unittest.TestCase):
    def test_seconds(self):
        self.assertEqual(humanise(45, "long"), "45 seconds")

    def test_minutes(self):
        self.assertEqual(humanise(120, "long"), "2 minutes")

    def test_singular(self):
        self.assertEqual(humanise(60, "long"), "1 minute")


class TestCallers(unittest.TestCase):
    def test_sla(self):
        self.assertEqual(sla.threshold_text(3600), "SLA 1h")

    def test_ticket(self):
        self.assertEqual(ticket.age_text(7200), "open for 2 hours")

    def test_errors(self):
        with self.assertRaises(ValueError):
            humanise(-1)
        with self.assertRaises(ValueError):
            humanise(10, "medium")


if __name__ == "__main__":
    unittest.main()
