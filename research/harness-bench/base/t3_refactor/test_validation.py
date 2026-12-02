import unittest

import order
import user
import validate


class TestEmailRule(unittest.TestCase):
    def test_accepts_typical(self):
        self.assertTrue(validate.is_valid_email("a.b@example.com"))

    def test_rejects_missing_at(self):
        self.assertFalse(validate.is_valid_email("nope.example.com"))

    def test_rejects_missing_tld(self):
        self.assertFalse(validate.is_valid_email("a@example"))

    def test_rejects_spaces(self):
        self.assertFalse(validate.is_valid_email("a b@example.com"))

    def test_rejects_empty(self):
        self.assertFalse(validate.is_valid_email(""))


class TestCallers(unittest.TestCase):
    def test_user_requires_name_and_email(self):
        self.assertTrue(user.user_is_valid({"name": "A", "email": "a@b.co"}))
        self.assertFalse(user.user_is_valid({"name": "", "email": "a@b.co"}))
        self.assertFalse(user.user_is_valid({"name": "A", "email": "bad"}))

    def test_order_requires_id_and_email(self):
        self.assertTrue(order.order_may_notify({"id": 1, "email": "a@b.co"}))
        self.assertFalse(order.order_may_notify({"id": 0, "email": "a@b.co"}))
        self.assertFalse(order.order_may_notify({"id": 1, "email": "bad"}))


if __name__ == "__main__":
    unittest.main()
