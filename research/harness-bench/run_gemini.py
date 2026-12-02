# -*- coding: utf-8 -*-
"""Run the Gemini CLI arm on every isolated cell and save its own JSON envelope.

Gemini CLI 0.71.1 is run straight out of the npm tarball (no global install) with
node, pointed at the magpie gateway through GOOGLE_GEMINI_BASE_URL so it uses the
same DeepSeek V4.1 Flash model as the other three arms.
"""
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
NODE = r"C:\Users\Darkness\AppData\Local\codegraph\current\node.exe"
GEMINI = r"C:\Users\Darkness\AppData\Local\Temp\gsp\package\bundle\gemini.js"
GHOME = r"C:\Users\Darkness\AppData\Local\Temp\geminihome"
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
ROOT = r"C:\hb6\runs"


def main():
    only = sys.argv[1:] or TASKS
    env = dict(os.environ)
    env.update({
        "GEMINI_CLI_HOME": GHOME,
        "GEMINI_CLI_TRUST_WORKSPACE": "true",
        "GOOGLE_GEMINI_BASE_URL": "http://127.0.0.1:3425",
        "GEMINI_API_KEY": "magpie",
        "GOOGLE_GENAI_USE_GCA": "false",
        "TERM": "xterm-256color",
    })
    out = {}
    for task in only:
        cell = os.path.join(ROOT, "agy", task)
        prompt = open(os.path.join(HERE, "iso_prompts", task + ".md"),
                      encoding="utf-8").read()
        t0 = time.time()
        p = subprocess.run(
            [NODE, GEMINI, "--skip-trust", "--approval-mode", "yolo",
             "-m", "auto/deepseek-v4.1-flash",
             "-p", prompt, "--output-format", "json"],
            cwd=cell, env=env, capture_output=True, timeout=1800,
            stdin=subprocess.DEVNULL)
        wall = time.time() - t0
        raw = p.stdout.decode("utf-8", "replace")
        try:
            js = json.loads(raw[raw.index("{"):])
        except Exception:
            js = {"_parse_error": raw[-2000:]}
        js["_wall_s"] = round(wall, 1)
        js["_exit"] = p.returncode
        js["_stderr"] = p.stderr.decode("utf-8", "replace")[-800:]
        out[task] = js
        st = (js.get("stats") or {})
        tools = st.get("tools") or {}
        ntool = sum((v.get("count") or 0) if isinstance(v, dict) else (v or 0)
                    for v in tools.values())
        print("%-14s %5.1fs exit=%s tools=%s in=%s out=%s" % (
            task, wall, p.returncode, ntool,
            st.get("inputTokens"), st.get("outputTokens")))
        sys.stdout.flush()
    dest = os.path.join(HERE, "gemini_round.json")
    with open(dest, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    print("wrote", dest)


if __name__ == "__main__":
    main()
