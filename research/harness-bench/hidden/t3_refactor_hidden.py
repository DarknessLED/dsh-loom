"""Extra cases for t3_refactor: behaviour unchanged AND the rule is single-sourced."""
import io
import os
import unittest

import order
import user
import validate


class TestSharedRule(unittest.TestCase):
    def test_validate_exposes_it(self):
        self.assertTrue(callable(validate.is_valid_email))
        self.assertTrue(validate.is_valid_email("a@b.co"))

    def test_callers_use_it(self):
        src = io.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "user.py"),
                      encoding="utf-8").read()
        self.assertIn("is_valid_email", src)

    def test_no_second_pattern(self):
        here = os.path.dirname(os.path.abspath(__file__))
        for mod in ("user.py", "order.py"):
            src = io.open(os.path.join(here, mod), encoding="utf-8").read()
            self.assertNotIn(r"\.[a-z]{2,}", src, mod + " still carries its own email regex")


class TestBehaviourKept(unittest.TestCase):
    def test_user_edges(self):
        self.assertFalse(user.user_is_valid({}))
        self.assertTrue(user.user_is_valid({"name": "x", "email": "x@y.zz"}))

    def test_order_edges(self):
        self.assertFalse(order.order_may_notify({}))
        self.assertTrue(order.order_may_notify({"id": 7, "email": "x@y.zz"}))
