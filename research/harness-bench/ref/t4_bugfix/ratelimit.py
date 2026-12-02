"""Token-bucket rate limiter."""


class Bucket:
    def __init__(self, capacity, rate, now=0.0):
        self.capacity = capacity
        self.rate = rate
        self.tokens = float(capacity)
        self.last = now

    def take(self, n, now):
        if n < 0:
            raise ValueError("n must not be negative")
        if now < self.last:
            raise ValueError("time must not go backwards")
        elapsed = now - self.last
        self.tokens = min(float(self.capacity), self.tokens + elapsed * self.rate)
        self.last = now
        if self.tokens >= n:
            self.tokens -= n
            return True
        return False
