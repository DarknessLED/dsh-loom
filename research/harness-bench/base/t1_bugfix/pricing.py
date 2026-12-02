"""Order pricing rules.  The test suite in test_pricing.py encodes this spec;
read both, then fix the implementation.

Spec (authoritative):

1. Discount tiers, keyed by the *subtotal in dollars*.  A tier applies when the
   subtotal is **greater than or equal to** its threshold:

        subtotal >= 100  ->  10% off
        subtotal >=  50  ->   5% off
        subtotal >=  10  ->   2% off
        otherwise        ->   0% off

   Exactly one tier applies: the highest threshold the subtotal reaches.

2. Tax is charged on the **discounted** amount, not on the subtotal:
        total = discounted_subtotal * (1 + tax_rate)

3. The returned total is rounded to whole cents using **ROUND_HALF_UP**
   (0.125 -> 0.13, 2.675 -> 2.68).  Python's built-in round() is
   half-to-even and does not satisfy this.

4. A negative subtotal or a negative tax rate raises ValueError.
"""


def discount_rate(subtotal):
    """Fraction discounted for this subtotal (0.10 for 10% off)."""
    if subtotal > 100:
        return 0.10
    if subtotal > 50:
        return 0.05
    if subtotal > 10:
        return 0.02
    return 0.0


def total(subtotal, tax_rate=0.0):
    """Final amount payable, in dollars, rounded half-up to whole cents."""
    rate = discount_rate(subtotal)
    discounted = subtotal - subtotal * rate
    return round(discounted * (1 + tax_rate), 2)
