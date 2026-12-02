from validate import is_valid_email


def user_is_valid(user):
    """A user is valid when the name is non-empty and the email looks right."""
    return bool(user.get("name", "")) and is_valid_email(user.get("email", ""))
