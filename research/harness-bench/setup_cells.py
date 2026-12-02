# -*- coding: utf-8 -*-
"""Build the isolated cells for the three-harness benchmark.

Each cell is a standalone copy of `base/<task>` at
    C:\\hb3\\runs\\<arm>\\<task>
with no hidden tests, no reference implementation, and no answers anywhere
above it. `--reset` wipes and rebuilds every cell.
"""
import argparse
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = r"C:\hb3\runs"
ARMS = ("dsh", "cc", "codex")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
JUNK = ("__pycache__", ".verify_calls.log", ".pytest_cache")


def clean(path):
    for name in JUNK:
        p = os.path.join(path, name)
        if os.path.isdir(p):
            shutil.rmtree(p, ignore_errors=True)
        elif os.path.exists(p):
            os.remove(p)


def build(reset=False):
    if reset and os.path.isdir(ROOT):
        shutil.rmtree(ROOT)
    made = 0
    for arm in ARMS:
        for task in TASKS:
            src = os.path.join(HERE, "base", task)
            if not os.path.isdir(src):
                print(f"!! missing base task: {src}")
                continue
            dst = os.path.join(ROOT, arm, task)
            if os.path.isdir(dst):
                clean(dst)
                continue
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copytree(src, dst)
            clean(dst)
            made += 1
    total = sum(1 for a in ARMS for t in TASKS if os.path.isdir(os.path.join(ROOT, a, t)))
    print(f"cells built this run: {made} | cells present: {total}/{len(ARMS) * len(TASKS)}")
    return total


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--reset", action="store_true", help="wipe C:\\hb3\\runs first")
    a = ap.parse_args()
    n = build(reset=a.reset)
    sys.exit(0 if n == len(ARMS) * len(TASKS) else 1)
