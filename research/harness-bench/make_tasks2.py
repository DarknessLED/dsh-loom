import io, os
HERE = os.path.dirname(os.path.abspath(__file__))
def w(p, t):
    fp = os.path.join(HERE, p); os.makedirs(os.path.dirname(fp), exist_ok=True)
    io.open(fp, "w", encoding="utf-8", newline="\n").write(t)

# ---- instrumented run.sh: logs every invocation so verification behaviour is measurable
for t in ("t1_bugfix","t2_feature","t3_refactor","t4_bugfix","t5_refactor"):
    w(f"base/{t}/run.sh", '''#!/bin/sh
cd "$(dirname "$0")" || exit 1
printf '%s\\n' "$(date +%s)" >> .verify_calls.log
exec python -m unittest -q __MOD__
'''.replace("__MOD__", {"t1_bugfix":"test_pricing","t2_feature":"test_textkit",
                        "t3_refactor":"test_validation","t4_bugfix":"test_ratelimit",
                        "t5_refactor":"test_notify"}[t]))

# ============================================================ t4: harder bugfix
w("base/t4_bugfix/ratelimit.py", '''\
"""Token-bucket rate limiter.  The implementation below is wrong; fix it.

Spec (authoritative):

A bucket starts full.  `take(n, now)` consumes n tokens at time `now` (seconds,
monotonically non-decreasing) and returns True on success.

1. Before a take, refill the bucket for the elapsed time since the previous
   operation:
       tokens = min(capacity, tokens + elapsed * rate)
   where elapsed is measured from the *previous operation's* time (any take,
   successful or not), not from the bucket's creation time.
2. A take succeeds when tokens >= n after refilling.  On success, subtract n.
   On failure, tokens are NOT changed (beyond the refill), and the previous
   operation time still advances.
3. `n == 0` always succeeds and still advances the operation time.
4. A take with n < 0 raises ValueError.
5. Going backwards in time (now < previous time) raises ValueError.

Note: a failed take must still consume the refill, i.e. the *next* take only
gets credit for time after this failed one.
"""


class Bucket:
    def __init__(self, capacity, rate, now=0.0):
        self.capacity = capacity
        self.rate = rate
        self.tokens = capacity
        self.last = now

    def take(self, n, now):
        elapsed = now - self.last
        self.tokens = self.tokens + elapsed * self.rate
        if self.tokens >= n:
            self.tokens = self.tokens - n
            return True
        return False
''')

w("base/t4_bugfix/test_ratelimit.py", '''\
import unittest

from ratelimit import Bucket


class TestBasics(unittest.TestCase):
    def test_starts_full(self):
        b = Bucket(10, 1.0)
        self.assertTrue(b.take(10, 0.0))

    def test_empty_bucket_blocks(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertFalse(b.take(1, 0.0))

    def test_refill(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertTrue(b.take(5, 5.0))

    def test_capacity_cap(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        b.take(10, 1000.0)
        self.assertFalse(b.take(1, 1000.0))


class TestEdges(unittest.TestCase):
    def test_zero_always_succeeds(self):
        b = Bucket(10, 1.0)
        b.take(10, 0.0)
        self.assertTrue(b.take(0, 0.0))

    def test_negative_n(self):
        b = Bucket(10, 1.0)
        with self.assertRaises(ValueError):
            b.take(-1, 0.0)

    def test_backwards_time(self):
        b = Bucket(10, 1.0)
        b.take(1, 10.0)
        with self.assertRaises(ValueError):
            b.take(1, 5.0)


if __name__ == "__main__":
    unittest.main()
''')

# ========================================================== t5: harder refactor
w("base/t5_refactor/notify.py", '''\
"""Notification helpers.

TODO: the notification decision is duplicated in `billing.py` and
`shipping.py`.  Extract one shared implementation and have both call it.

Beware: the two callers do NOT behave identically.  `billing` notifies only when
the address is confirmed, `shipping` notifies regardless.  The shared function
must keep both behaviours (a parameter), not force one of them.
"""


def notify_when(address, confirmed_only):
    """Whether a notification should be sent for `address`."""
    raise NotImplementedError
''')

w("base/t5_refactor/billing.py", '''\


def billing_notifies(customer):
    address = customer.get("address", "")
    confirmed = customer.get("address_confirmed", False)
    if not address:
        return False
    if not confirmed:
        return False
    return "@" in address
''')

w("base/t5_refactor/shipping.py", '''\


def shipping_notifies(order):
    address = order.get("address", "")
    if not address:
        return False
    return "@" in address
''')

w("base/t5_refactor/test_notify.py", '''\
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
''')

print("t4 + t5 written; run.sh instrumented")
