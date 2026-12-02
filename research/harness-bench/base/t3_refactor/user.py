import re

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$")


def user_is_valid(user):
    """A user is valid when the name is non-empty and the email looks right."""
    name = user.get("name", "")
    email = user.get("email", "")
    return bool(name) and bool(EMAIL_RE.match(email))
