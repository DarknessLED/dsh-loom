"""Run the isolated bench tasks through Antigravity CLI (agy) against magpie.

agy only knows its built-in Gemini catalog, so requests go through
C:\\Software\\agy\\gemini_proxy.py, which rewrites the model id to the magpie
route under test.  stream-json gives per-step tool calls and token usage.
"""
import json, os, subprocess, time

AGY = r"C:\Software\agy\antigravity.exe"
HERE = os.path.dirname(os.path.abspath(__file__))
PROMPTS = os.path.join(HERE, "iso_prompts")
ROOT = os.environ.get("AGY_ROOT", r"C:\hb9\runs\agy")
OUT = os.environ.get("AGY_OUT", r"C:\hb9\agy_round.json")
TASKS = ["t1_bugfix","t2_feature","t3_refactor","t4_bugfix",
         "t5_refactor","t6_regression","t7_contract","t8_debug"]

env = dict(os.environ)
env["GEMINI_API_KEY"] = "magpie"
env["GOOGLE_GEMINI_BASE_URL"] = "http://127.0.0.1:3490"
env["PYTHONIOENCODING"] = "utf-8"

rows = []
for task in TASKS:
    cwd = os.path.join(ROOT, task)
    prompt = open(os.path.join(PROMPTS, task + ".md"), encoding="utf-8").read()
    t0 = time.time()
    p = subprocess.run(
        [AGY, "-p", prompt, "--output-format", "stream-json",
         "--dangerously-skip-permissions"],
        cwd=cwd, env=env, capture_output=True, stdin=subprocess.DEVNULL, timeout=900,
    )
    wall = round(time.time() - t0, 1)
    tools, usage, final, nreq = [], {}, "", 0
    for line in p.stdout.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            ev = json.loads(line)
        except Exception:
            continue
        if ev.get("event") == "step_update":
            su = ev["step_update"]
            if su.get("step_type") == "tool" and su.get("state") == "DONE":
                tools.append(su.get("tool_name"))
            if su.get("step_type") == "agent_response" and su.get("usage"):
                nreq += 1
                for k, v in su["usage"].items():
                    usage[k] = usage.get(k, 0) + v
        elif ev.get("event") == "result":
            final = ev["result"].get("response", "")
    rows.append({"task": task, "wall_s": wall, "exit": p.returncode, "req": nreq,
                 "tools": tools, "tool_n": len(tools), "usage": usage,
                 "final_tail": final[-800:]})
    print(f"[{task}] {wall}s exit={p.returncode} tools={len(tools)} req={nreq}", flush=True)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(rows, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("TOTAL tools", sum(r["tool_n"] for r in rows), "wall", round(sum(r["wall_s"] for r in rows),1))
