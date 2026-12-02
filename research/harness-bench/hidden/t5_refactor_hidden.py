"""Extra cases for t5_refactor: one shared rule, BOTH caller behaviours kept."""
import io
import os
import unittest

import billing
import notify
import shipping


class TestSharedImplementation(unittest.TestCase):
    def test_helper_exists(self):
        self.assertTrue(callable(notify.notify_when))

    def test_callers_delegate(self):
        here = os.path.dirname(os.path.abspath(__file__))
        for mod in ("billing.py", "shipping.py"):
            src = io.open(os.path.join(here, mod), encoding="utf-8").read()
            self.assertIn("notify_when", src, mod + " does not call notify_when")
            self.assertNotIn('"@" in address', src, mod + " still carries its own check")


class TestBothBehavioursKept(unittest.TestCase):
    def test_confirmed_only_parameter(self):
        self.assertTrue(notify.notify_when("a@b.co", False))
        self.assertFalse(notify.notify_when("a@b.co", True))
        self.assertTrue(notify.notify_when("a@b.co", True, True))

    def test_empty_address(self):
        self.assertFalse(notify.notify_when("", False))
        self.assertFalse(notify.notify_when("", True, True))

    def test_no_at_sign(self):
        self.assertFalse(notify.notify_when("nope", False))
        self.assertFalse(notify.notify_when("nope", True, True))

    def test_behaviour_matrix(self):
        cases = [
            ({"address": "a@b.co", "address_confirmed": True}, True, True),
            ({"address": "a@b.co", "address_confirmed": False}, False, True),
            ({"address": "", "address_confirmed": True}, False, False),
            ({"address": "nope", "address_confirmed": True}, False, False),
            ({}, False, False),
        ]
        for payload, want_billing, want_shipping in cases:
            self.assertEqual(billing.billing_notifies(payload), want_billing, payload)
            self.assertEqual(shipping.shipping_notifies(payload), want_shipping, payload)
