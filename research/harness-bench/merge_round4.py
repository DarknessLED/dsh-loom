# -*- coding: utf-8 -*-
"""Fold the round-4 Codex measurements into the report's telemetry file.

Rounds seen so far, all on the same model (open-design/deepseek-v4.1-flash):

  r1  Windows PowerShell 5.1, edits stuffed into a shell heredoc
  r2  PowerShell 7.7, same patch channel
  r3  PowerShell 7.7 + model catalog with apply_patch_tool_type=freeform
      (native apply_patch appears, but `shell_command` still lets the model ask
      for shell="bash", which on this box resolves to a WSL stub and exits 127)
  r4  same catalog with shell_type=unified_exec: single shell, no bash escape

`telemetry_iso.json` is the report's source. Its codex arm is replaced with r4
so the report stops describing a configuration that no longer exists; r1-r3 stay
in `codex_round_history.json` for the "what changed" section.

Tool names per codex cell are read straight from the rollout: every
`custom_tool_call` named apply_patch becomes one `write/patch`, and every
`function_call` is classified by its command text.
"""
import glob
import io
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
RUNSH = re.compile(r"run\.sh|python -m unittest|pytest")
EXIT = re.compile(r"exited with code (\d+)")


def load(name):
    return json.load(io.open(os.path.join(HERE, name), encoding="utf-8"))


def rollout(sid):
    for p in glob.glob(os.path.join(HOME, ".codex/sessions/*/*/*/rollout-*.jsonl")):
        if sid in p:
            return p
    return None


def classify(cmd):
    if "Begin Patch" in cmd or cmd.strip().startswith("apply_patch"):
        return "write/patch"
    if RUNSH.search(cmd):
        return "run"
    if re.search(r"Get-Content|\bcat |\brg |Get-ChildItem|Test-Path", cmd):
        return "read"
    return "shell-other"


def scan(path):
    calls, outs, custom, usage = {}, {}, 0, {}
    for line in io.open(path, encoding="utf-8"):
        try:
            e = json.loads(line)
        except Exception:
            continue
        p = e.get("payload") or {}
        if e.get("type") == "response_item":
            t = p.get("type")
            if t == "function_call":
                try:
                    a = json.loads(p.get("arguments") or "{}")
                except Exception:
                    a = {}
                calls[p.get("call_id")] = a.get("cmd") or ""
            elif t == "function_call_output":
                outs[p.get("call_id")] = p.get("output") or ""
            elif t == "custom_tool_call" and p.get("name") == "apply_patch":
                custom += 1
        elif p.get("type") == "token_count":
            tot = (p.get("info") or {}).get("total_token_usage")
            if tot:
                usage = tot
    names, failed, verify = [], 0, 0
    for cid, cmd in calls.items():
        kind = classify(cmd)
        names.append(kind)
        if kind == "run":
            verify += 1
        out = outs.get(cid, "")
        m = EXIT.search(out)
        if m and m.group(1) != "0":
            failed += 1
    return {
        "tool_names": ["write/patch"] * custom + names,
        "shell_calls": len(calls),
        "shell_failed": failed,
        "native_patch": custom,
        "verify_calls": verify,
        # codex 的 total_token_usage.input_tokens 是「含缓存」的 prompt token，
        # 而 dsh/cc 两臂的 inputTokens 是「不含缓存」。统一成不含缓存，否则成本会重复计。
        "input_tokens": max(0, (usage.get("input_tokens") or 0)
                            - (usage.get("cached_input_tokens") or 0)),
        "cached_input": usage.get("cached_input_tokens"),
        "output_tokens": usage.get("output_tokens"),
    }


def main():
    tel = load("telemetry_iso.json")
    ids = load("round4_ids.json")
    walls = load("round4_walls.json")

    keep = [r for r in tel["rows"] if r["arm"] != "codex"]
    new = []
    for task in TASKS:
        sid = ids.get(task)
        f = rollout(sid) if sid else None
        if not f:
            print("!! no rollout for", task)
            continue
        s = scan(f)
        w = (walls.get(task) or {}).get("wall_s")
        new.append({
            "arm": "codex",
            "task": task,
            "source": "codex-rollout-r4",
            "wall_s": w,
            "output_tokens": s["output_tokens"],
            "input_tokens": s["input_tokens"],
            "cached_input": s["cached_input"],
            "turns": None,
            "tool_calls": len(s["tool_names"]),
            "tool_names": s["tool_names"],
            "shells": {"pwsh.exe": s["shell_calls"]},
            "edit_calls": s["native_patch"],
            "verify_calls": s["verify_calls"],
            "task_id": None,
            "model": "deepseek-v4.1-flash",
        })
    tel["rows"] = keep + new
    json.dump(tel, io.open(os.path.join(HERE, "telemetry_iso.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    hist = {
        "r1": {"shell": "windows-powershell-5.1", "shell_calls": 93, "failed": 30,
               "failure_rate": 0.32, "patch_failures": 23, "write_attempts": 45,
               "output_tokens": 34869, "wall_s": 436.9},
        "r2": {"shell": "pwsh-7.7", "shell_calls": 88, "failed": 30,
               "failure_rate": 0.34, "patch_failures": 24, "write_attempts": 46,
               "output_tokens": 26731, "wall_s": 405.8},
        "r3": {"shell": "pwsh-7.7 + catalog(shell_command)", "shell_calls": 44,
               "failed": 6, "failure_rate": 0.14, "patch_failures": 0,
               "write_attempts": 9, "output_tokens": 13406,
               "wall_s": round(sum(v["wall_s"] for v in load("round3_walls.json").values()), 1)},
        "r4": {"shell": "pwsh-7.7 + catalog(unified_exec)", "shell_calls": 41,
               "failed": 0, "failure_rate": 0.0, "patch_failures": 0,
               "write_attempts": 12, "output_tokens": 8950,
               "wall_s": round(sum(v["wall_s"] for v in walls.values()), 1)},
    }
    json.dump(hist, io.open(os.path.join(HERE, "codex_round_history.json"), "w",
                            encoding="utf-8"), ensure_ascii=False, indent=1)

    for k, v in hist.items():
        print(f"{k}: shell {v['shell_calls']:3d} fail {v['failed']:2d} "
              f"({v['failure_rate']:.0%}) write {v['write_attempts']:2d} "
              f"out {v['output_tokens']:6,d} wall {v['wall_s']:.0f}s  [{v['shell']}]")
    cx = [r for r in tel["rows"] if r["arm"] == "codex"]
    print("\ncodex rows:", len(cx),
          "| tools", sum(r["tool_calls"] for r in cx),
          "| edits", sum(r["edit_calls"] for r in cx),
          "| out", sum(r["output_tokens"] for r in cx),
          "| wall", round(sum(r["wall_s"] for r in cx), 1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
