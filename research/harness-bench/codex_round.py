# -*- coding: utf-8 -*-
"""Analyse one Codex round from its codex session rollouts.

Usage:  python codex_round.py round3_ids.json [--label r3]

Reports, per task and in total:
  * how many shell commands codex ran, and how many failed
  * whether codex used its native `apply_patch` tool or stuffed
    `*** Begin Patch` into a shell command
  * which shell it asked for ("powershell" vs "bash" in args.shell) and
    whether that shell actually executed (bash on this Windows box resolves to
    a wsl stub that exits 127)
  * token totals from the last `token_count` record
"""
import argparse
import glob
import io
import json
import os
import re
import sys

HOME = os.path.expanduser("~")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
EXIT = re.compile(r"exited with code (\d+)")
HERE = os.path.dirname(os.path.abspath(__file__))


def rollout(sid):
    hits = [p for p in glob.glob(os.path.join(HOME, ".codex/sessions/*/*/*/rollout-*.jsonl"))
            if sid in p]
    return hits[0] if hits else None


def scan(path):
    calls, outs, custom = {}, {}, []
    usage, bash_fail = {}, 0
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
                calls[p.get("call_id")] = a
            elif t == "function_call_output":
                outs[p.get("call_id")] = p.get("output") or ""
            elif t == "custom_tool_call":
                custom.append(p.get("name"))
        elif p.get("type") == "token_count":
            tot = (p.get("info") or {}).get("total_token_usage")
            if tot:
                usage = tot
    rows = []
    for cid, a in calls.items():
        out = outs.get(cid, "")
        m = EXIT.search(out)
        code = int(m.group(1)) if m else None
        rows.append({"shell": a.get("shell"), "cmd": a.get("cmd") or "",
                     "exit": code, "wsl_stub": "wsl:" in out or "/bin/bash: line 1" in out})
        if a.get("shell") == "bash" and code == 127:
            bash_fail += 1
    return rows, custom, usage, bash_fail


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ids")
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    ids = json.load(io.open(os.path.join(HERE, a.ids), encoding="utf-8"))
    out = []
    for task in TASKS:
        sid = ids.get(task)
        f = rollout(sid) if sid else None
        if not f:
            print("!! no rollout for", task)
            continue
        rows, custom, usage, bf = scan(f)
        bad = [r for r in rows if r["exit"] not in (0, None)]
        out.append({
            "task": task,
            "session": sid,
            "shell_calls": len(rows),
            "shell_failed": len(bad),
            "bash_requests": len([r for r in rows if r["shell"] == "bash"]),
            "bash_unavailable": bf,
            "native_patch_calls": len([c for c in custom if c == "apply_patch"]),
            "patch_in_shell": len([r for r in rows if "Begin Patch" in r["cmd"]]),
            "input_tokens": usage.get("input_tokens"),
            "cached_input": usage.get("cached_input_tokens"),
            "output_tokens": usage.get("output_tokens"),
            "failures": [{"shell": r["shell"], "exit": r["exit"],
                          "cmd": r["cmd"][:60]} for r in bad],
        })
    name = a.out or (os.path.splitext(a.ids)[0] + "_analysis.json")
    json.dump(out, io.open(os.path.join(HERE, name), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    print(f"{'task':14s} {'shell':>6s} {'fail':>5s} {'bash':>5s} {'b+fail':>7s} "
          f"{'native':>7s} {'p-in-sh':>8s} {'out_tok':>8s}")
    agg = dict(shell=0, fail=0, bash=0, bashfail=0, native=0, pinsh=0, out=0)
    for r in out:
        print(f"{r['task']:14s} {r['shell_calls']:6d} {r['shell_failed']:5d} "
              f"{r['bash_requests']:5d} {r['bash_unavailable']:7d} "
              f"{r['native_patch_calls']:7d} {r['patch_in_shell']:8d} "
              f"{r['output_tokens'] or 0:8d}")
        agg["shell"] += r["shell_calls"]
        agg["fail"] += r["shell_failed"]
        agg["bash"] += r["bash_requests"]
        agg["bashfail"] += r["bash_unavailable"]
        agg["native"] += r["native_patch_calls"]
        agg["pinsh"] += r["patch_in_shell"]
        agg["out"] += r["output_tokens"] or 0
    print(f"\ntotal: shell {agg['shell']}, failed {agg['fail']} "
          f"({agg['fail'] / agg['shell']:.0%}), bash requests {agg['bash']} "
          f"(unavailable {agg['bashfail']}), native patch {agg['native']}, "
          f"patch-in-shell {agg['pinsh']}, out {agg['out']:,}")
    print("wrote", name)


if __name__ == "__main__":
    sys.exit(main())
