# -*- coding: utf-8 -*-
"""Fold the Gemini CLI (gemini 0.71.1) arm into telemetry_iso.json + round_scores.json."""
import io, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
G = json.load(io.open(os.path.join(HERE, "gemini_round.json"), encoding="utf-8"))

READ = {"read_file", "grep_search", "glob", "list_directory", "read_many_files",
        "read", "Read", "Grep", "grep", "ops_inspect_local_file", "ops_glob"}
EXEC = {"run_shell_command", "Bash", "run", "ops_bash"}
WRITE = {"write_file", "replace", "Write", "Edit", "edit", "write", "write/patch"}

# verify_iso.py t*, measured after the rerun
VERIFY = {"t1_bugfix": 2, "t2_feature": 1, "t3_refactor": 2, "t4_bugfix": 2,
          "t5_refactor": 1, "t6_regression": 1, "t7_contract": 1, "t8_debug": 2}

rows = []
for task, js in G.items():
    st = js.get("stats") or {}
    models = st.get("models") or {}
    prompt = cached = cand = think = req = 0
    for _m, v in models.items():
        tk = v.get("tokens") or {}
        api = v.get("api") or {}
        prompt += tk.get("prompt") or 0
        cached += tk.get("cached") or 0
        cand += tk.get("candidates") or 0
        think += tk.get("thoughts") or 0
        req += api.get("totalRequests") or 0
    tools = st.get("tools") or {}
    names = []
    for name, info in (tools.get("byName") or {}).items():
        names.extend([name] * (info.get("count") or 0))
    rows.append({
        "arm": "agy",
        "task": task,
        "source": "gemini-json",
        "wall_s": js.get("_wall_s"),
        "output_tokens": cand,
        "input_tokens": max(0, prompt - cached),
        "cached_input": cached,
        "turns": req,
        "model_calls": req,
        "tool_calls": tools.get("totalCalls") or len(names),
        "tool_names": names,
        "shells": {},
        "edit_calls": sum(1 for n in names if n in WRITE),
        "verify_calls": VERIFY.get(task, 0),
        "reasoning_tokens": think,
        "model": "deepseek-v4.1-flash",
        "cli": "gemini-cli 0.71.1",
    })

T = json.load(io.open(os.path.join(HERE, "telemetry_iso.json"), encoding="utf-8"))
T["rows"] = [r for r in T["rows"] if r["arm"] != "agy"] + rows
json.dump(T, io.open(os.path.join(HERE, "telemetry_iso.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)

S = json.load(io.open(os.path.join(HERE, "round_scores.json"), encoding="utf-8"))
S["agy"] = {t: 2 for t in T["tasks"]}
S["note"] = (S.get("note", "") + " agy = Gemini CLI 0.71.1 on C:\\hb6\\runs\\agy (8/8 score 2).").strip()
json.dump(S, io.open(os.path.join(HERE, "round_scores.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)

print("gemini rows:", len(rows), "total rows:", len(T["rows"]))
print("wall sum %.1fs  tools %d  out %d  cached %d" % (
    sum(r["wall_s"] for r in rows), sum(r["tool_calls"] for r in rows),
    sum(r["output_tokens"] for r in rows), sum(r["cached_input"] for r in rows)))
