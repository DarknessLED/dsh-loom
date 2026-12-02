import unittest

import billing
import notify
import shipping


class TestShared(unittest.TestCase):
    def test_billing_path(self):
        self.assertTrue(billing.billing_notifies({"address": "a@b.co", "address_confirmed": True}))
        self.assertFalse(billing.billing_notifies({"address": "a@b.co", "address_confirmed": False}))
        self.assertFalse(billing.billing_notifies({"address": "", "address_confirmed": True}))

    def test_shipping_path(self):
        self.assertTrue(shipping.shipping_notifies({"address": "a@b.co"}))
        self.assertFalse(shipping.shipping_notifies({"address": "nope"}))
        self.assertFalse(shipping.shipping_notifies({}))


if __name__ == "__main__":
    unittest.main()
