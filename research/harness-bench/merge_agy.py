# -*- coding: utf-8 -*-
"""Fold the Antigravity CLI (agy 1.5.18) arm into telemetry_iso.json + round_scores.json."""
import io, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
R = json.load(io.open(os.environ.get("AGY_OUT", r"C:\hb9\agy_round.json"), encoding="utf-8"))

READ = {"read_file", "grep_search", "glob", "list_directory", "read_many_files"}
EXEC = {"run_command", "run_shell_command"}
WRITE = {"edit_file", "write_file", "replace"}

SCORES = {t: 2 for t in ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
                         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]}

rows = []
for r in R:
    u = r["usage"]
    rows.append({
        "arm": "agy",
        "task": r["task"],
        "source": "agy-stream-json",
        "wall_s": r["wall_s"],
        "output_tokens": u.get("output_tokens", 0),
        "input_tokens": u.get("input_tokens", 0),
        "cached_input": u.get("cache_read_tokens", 0),
        "turns": r["req"],
        "model_calls": r["req"],
        "tool_calls": r["tool_n"],
        "tool_names": r["tools"],
        "shells": {"pwsh.exe": sum(1 for t in r["tools"] if t == "run_command")},
        "edit_calls": sum(1 for t in r["tools"] if t in WRITE),
        "verify_calls": 0,
        "reasoning_tokens": u.get("thinking_tokens", 0),
        "model": "deepseek-v4.1-flash",
        "cli": "agy 1.5.18",
    })

T = json.load(io.open(os.path.join(HERE, "telemetry_iso.json"), encoding="utf-8"))
T["rows"] = [x for x in T["rows"] if x["arm"] != "agy"] + rows
json.dump(T, io.open(os.path.join(HERE, "telemetry_iso.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)

S = json.load(io.open(os.path.join(HERE, "round_scores.json"), encoding="utf-8"))
S["agy"] = SCORES
S["note"] = ("verify_iso.py scores. dsh/cc from C:\\hb3; codex from C:\\hb5 (round 4); "
             "gcli = Gemini CLI 0.71.1 on C:\\hb6; agy = Antigravity CLI 1.5.18 on C:\\hb9 (8/8).")
json.dump(S, io.open(os.path.join(HERE, "round_scores.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print("agy rows", len(rows), "tools", sum(r["tool_calls"] for r in rows),
      "wall", round(sum(r["wall_s"] for r in rows), 1))
