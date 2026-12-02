"""Extra cases for t7_contract: both styles, both callers, floor not round."""
import unittest

import sla
import ticket
from duration import humanise


class TestFloors(unittest.TestCase):
    def test_just_under_minute(self):
        self.assertEqual(humanise(59), "59s")
        self.assertEqual(humanise(59, "long"), "59 seconds")

    def test_one_second(self):
        self.assertEqual(humanise(1, "long"), "1 second")

    def test_one_hour(self):
        self.assertEqual(humanise(3600, "long"), "1 hour")

    def test_one_day(self):
        self.assertEqual(humanise(86400, "long"), "1 day")
        self.assertEqual(humanise(86400), "1d")

    def test_floors_hours(self):
        self.assertEqual(humanise(7199), "1h")

    def test_floors_days(self):
        self.assertEqual(humanise(172799), "1d")

    def test_zero(self):
        self.assertEqual(humanise(0), "0s")
        self.assertEqual(humanise(0, "long"), "0 seconds")


class TestCallersExact(unittest.TestCase):
    def test_sla_shapes(self):
        self.assertEqual(sla.threshold_text(45), "SLA 45s")
        self.assertEqual(sla.threshold_text(86400), "SLA 1d")

    def test_ticket_shapes(self):
        self.assertEqual(ticket.age_text(60), "open for 1 minute")
        self.assertEqual(ticket.age_text(86400), "open for 1 day")
        self.assertEqual(ticket.age_text(172800), "open for 2 days")


class TestErrors(unittest.TestCase):
    def test_negative(self):
        with self.assertRaises(ValueError):
            humanise(-0.5)

    def test_bad_style(self):
        with self.assertRaises(ValueError):
            humanise(1, "verbose")
