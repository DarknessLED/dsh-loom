"""Notification helpers.

TODO: the notification decision is duplicated in `billing.py` and
`shipping.py`.  Extract one shared implementation and have both call it.

Beware: the two callers do NOT behave identically.  `billing` notifies only when
the address is confirmed, `shipping` notifies regardless.  The shared function
must keep both behaviours (a parameter), not force one of them.

Spec for notify_when(address, confirmed_only, confirmed=False):

1. `address` is a string.  An empty address returns False.
2. An address with no "@" returns False.
3. `confirmed_only=False` returns True for any non-empty address containing "@",
   regardless of `confirmed`.
4. `confirmed_only=True` returns True only when `confirmed` is also True.
5. Keep the third parameter optional and defaulting to False -- `billing` passes
   the customer's confirmation flag positionally as the third argument.
"""


def notify_when(address, confirmed_only, confirmed=False):
    """Whether a notification should be sent for `address`."""
    if not address:
        return False
    if confirmed_only and not confirmed:
        return False
    return "@" in address
