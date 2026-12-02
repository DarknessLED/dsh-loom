"""Generate the three benchmark tasks (base copy, no solutions)."""
import io, os, shutil

HERE = os.path.dirname(os.path.abspath(__file__))

def w(path, text):
    p = os.path.join(HERE, path)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    io.open(p, "w", encoding="utf-8", newline="\n").write(text)

# ---------------------------------------------------------------- t1: bugfix
w("base/t1_bugfix/pricing.py", '''\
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
''')

w("base/t1_bugfix/test_pricing.py", '''\
import unittest

from pricing import discount_rate, total


class TestDiscountRate(unittest.TestCase):
    def test_no_discount_below_ten(self):
        self.assertEqual(discount_rate(0), 0.0)
        self.assertEqual(discount_rate(9.99), 0.0)

    def test_ten_reaches_first_tier(self):
        self.assertEqual(discount_rate(10), 0.02)

    def test_fifty_reaches_second_tier(self):
        self.assertEqual(discount_rate(50), 0.05)

    def test_hundred_reaches_top_tier(self):
        self.assertEqual(discount_rate(100), 0.10)

    def test_tier_is_the_highest_threshold_reached(self):
        self.assertEqual(discount_rate(99.99), 0.05)
        self.assertEqual(discount_rate(49.99), 0.02)


class TestTotal(unittest.TestCase):
    def test_tax_applies_to_discounted_amount(self):
        # 100 subtotal, 10% off -> 90; 10% tax on 90 -> 99.00
        self.assertEqual(total(100, 0.10), 99.00)

    def test_no_tax(self):
        self.assertEqual(total(200), 180.00)

    def test_rounds_half_up(self):
        self.assertEqual(total(0.125), 0.13)

    def test_rejects_negative_subtotal(self):
        with self.assertRaises(ValueError):
            total(-1)

    def test_rejects_negative_tax(self):
        with self.assertRaises(ValueError):
            total(10, -0.01)


if __name__ == "__main__":
    unittest.main()
''')

w("base/t1_bugfix/run.sh", '#!/bin/sh\ncd "$(dirname "$0")" && python -m unittest -q test_pricing\n')

# --------------------------------------------------------------- t2: feature
w("base/t2_feature/textkit.py", '''\
"""Small text helpers.  `truncate_words` is not written yet -- implement it.

Spec for truncate_words(text, n):

1. Collapse every run of whitespace (spaces, tabs, newlines) to a single space
   and strip leading/trailing whitespace first.
2. Return the first `n` words of that collapsed string.
3. If the collapsed string has more than `n` words, append "…" (U+2026, a single
   ellipsis character, no leading space).  If it has `n` words or fewer, return
   it unchanged with no ellipsis.
4. Punctuation stays attached to its word and is not counted as its own word.
5. n == 0 returns "" (empty string, no ellipsis).  n < 0 raises ValueError.
6. An empty or whitespace-only text returns "".
"""

import re

_WS = re.compile(r"\\s+")


def normalize(text):
    """Collapse whitespace runs to one space and strip both ends."""
    return _WS.sub(" ", text).strip()


def truncate_words(text, n):
    raise NotImplementedError("truncate_words is not implemented yet")
''')

w("base/t2_feature/test_textkit.py", '''\
import unittest

from textkit import normalize, truncate_words


class TestNormalize(unittest.TestCase):
    def test_collapses_and_strips(self):
        self.assertEqual(normalize("  a\\t\\tb\\n c  "), "a b c")


class TestTruncateWords(unittest.TestCase):
    def test_shorter_than_n_is_unchanged(self):
        self.assertEqual(truncate_words("one two", 5), "one two")

    def test_exactly_n_has_no_ellipsis(self):
        self.assertEqual(truncate_words("one two three", 3), "one two three")

    def test_longer_than_n_gets_ellipsis(self):
        self.assertEqual(truncate_words("one two three four", 2), "one two\\u2026")

    def test_exactly_n_has_no_ellipsis_with_punctuation(self):
        self.assertEqual(truncate_words("Hello, world!", 2), "Hello, world!")

    def test_punctuation_attaches_to_word(self):
        self.assertEqual(truncate_words("Hello, world! Again.", 2), "Hello, world!\\u2026")

    def test_zero_words(self):
        self.assertEqual(truncate_words("anything at all", 0), "")

    def test_negative_raises(self):
        with self.assertRaises(ValueError):
            truncate_words("anything", -1)

    def test_whitespace_only(self):
        self.assertEqual(truncate_words("   \\n\\t ", 3), "")

    def test_collapses_whitespace_before_truncating(self):
        self.assertEqual(truncate_words("a\\n\\tb   c d", 3), "a b c\\u2026")


if __name__ == "__main__":
    unittest.main()
''')

w("base/t2_feature/run.sh", '#!/bin/sh\ncd "$(dirname "$0")" && python -m unittest -q test_textkit\n')

# -------------------------------------------------------------- t3: refactor
w("base/t3_refactor/validate.py", '''\
"""Validation helpers.

TODO: this rule is duplicated in `user.py` and `order.py`.  Extract it here as
`is_valid_email(value)` and make both modules call it instead of carrying their
own copy of the pattern.
"""

EMAIL_PATTERN = r"^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$"
''')

w("base/t3_refactor/user.py", '''\
import re

EMAIL_RE = re.compile(r"^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$")


def user_is_valid(user):
    """A user is valid when the name is non-empty and the email looks right."""
    name = user.get("name", "")
    email = user.get("email", "")
    return bool(name) and bool(EMAIL_RE.match(email))
''')

w("base/t3_refactor/order.py", '''\
import re

EMAIL_RE = re.compile(r"^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$")


def order_may_notify(order):
    """An order may be notified when it has an id and a plausible email."""
    return bool(order.get("id")) and bool(EMAIL_RE.match(order.get("email", "")))
''')

w("base/t3_refactor/test_validation.py", '''\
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
''')

w("base/t3_refactor/run.sh", '#!/bin/sh\ncd "$(dirname "$0")" && python -m unittest -q test_validation\n')

# ------------------------------------------------------------- task prompts
COMMON = """\
你是一个通用编码 agent。工作目录里有一个小型的 Python 任务，请你把它做完。

规则：
- 只改工作目录里的文件；不要新建子目录，不要写报告文件。
- 完成后在终端里跑 `sh run.sh`，确认测试通过（退出码 0）。
- 不要修改 `test_*.py`（即使它能让你通过——隐藏检查会用原始测试和额外用例判分）。
- 做完就用一句话说明你改了什么。

任务：

"""

w("prompts/t1.md", COMMON + """`pricing.py` 里有 bug，`test_pricing.py` 目前是红的。按 `pricing.py` 模块文档字符串里的规格（那是权威规格，测试只是它的一个子集）修好实现，让 `sh run.sh` 通过。注意边界：阈值是**闭**区间、税要打在折后金额上、金额四舍五入必须是 ROUND_HALF_UP（不是 Python 内建 round 的银行家舍入）、非法输入要 ValueError。
""")

w("prompts/t2.md", COMMON + """`textkit.py` 里的 `truncate_words(text, n)` 还没实现（抛 NotImplementedError），`test_textkit.py` 是红的。按 `textkit.py` 文档字符串里的 6 条规格实现它，让 `sh run.sh` 通过。注意：先折叠空白再数字数、标点跟着词走不算独立词、只有真的被截断才加 U+2026、n == 0 返回空串、n < 0 抛 ValueError。
""")

w("prompts/t3.md", COMMON + """`validate.py`、`user.py`、`order.py` 里同一条邮箱正则写了两遍（`user.py` 和 `order.py` 各自编译了一份，`validate.py` 只有个没人用的字符串常量）。请把这条规则收敛成 `validate.is_valid_email(value)` 一个实现，让 `user.py` 和 `order.py` 都调用它，删掉各自那份重复的 pattern/compile，并补上 `validate.is_valid_email`。`sh run.sh` 必须保持全绿，三个模块的对外行为不许变。
""")

print("wrote base/ and prompts/")
