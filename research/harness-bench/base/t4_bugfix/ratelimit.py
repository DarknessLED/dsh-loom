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
