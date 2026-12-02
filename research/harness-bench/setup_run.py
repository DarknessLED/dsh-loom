"""usage: python setup_run.py <arm> <task>  ->  copies base/<task> to runs/<arm>/<task>"""
import os, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__))
arm, task = sys.argv[1], sys.argv[2]
dst = os.path.join(HERE, "runs", arm, task)
shutil.rmtree(dst, ignore_errors=True)
os.makedirs(os.path.dirname(dst), exist_ok=True)
shutil.copytree(os.path.join(HERE, "base", task), dst)
print(dst)
