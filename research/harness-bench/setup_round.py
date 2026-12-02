# -*- coding: utf-8 -*-
"""Build one isolated round of cells under a fresh root, for one arm.

Round 3 (this script's purpose): re-run the Codex arm after giving codex the
model catalog metadata that turns `apply_patch` back into a native tool.
Cells live at C:\\hb4\\runs\\<arm>\\<task> - outside the bench tree, so no
hidden tests or reference implementations are reachable from a cell.
"""
import argparse
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("arm")
    ap.add_argument("--root", default=r"C:\hb4\runs")
    a = ap.parse_args()
    made = []
    for task in TASKS:
        src = os.path.join(HERE, "base", task)
        if not os.path.isdir(src):
            print("!! missing base task: %s" % src)
            continue
        dst = os.path.join(a.root, a.arm, task)
        if os.path.isdir(dst):
            shutil.rmtree(dst)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copytree(src, dst)
        clean(dst)
        made.append(dst)
    print("built %d cells under %s" % (len(made), os.path.join(a.root, a.arm)))
    for p in made:
        print(" ", p)
    return 0 if len(made) == len(TASKS) else 1


if __name__ == "__main__":
    sys.exit(main())
