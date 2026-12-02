"""Validation helpers.

TODO: this rule is duplicated in `user.py` and `order.py`.  Extract it here as
`is_valid_email(value)` and make both modules call it instead of carrying their
own copy of the pattern.
"""

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$"
