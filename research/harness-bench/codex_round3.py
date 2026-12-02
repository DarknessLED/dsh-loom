# -*- coding: utf-8 -*-
"""Round 3: measure the Codex arm after `apply_patch` became a native tool.

Round 1 = Windows PowerShell 5.1, patch through a shell heredoc.
Round 2 = PowerShell 7.7, same patch channel.
Round 3 = PowerShell 7.7 + model catalog metadata -> codex calls its own
          `apply_patch` tool instead of stuffing `*** Begin Patch` into a
          shell command.

The point of the measurement: rounds 1 and 2 failed on 32-34% of commands and
spent 24-26/37-38 of their patch attempts on retries. If the patch channel was
the problem, round 3's failure rate and edit attempts should collapse.
"""
import glob
import io
import json
import os
import re
import sys

HOME = os.path.expanduser("~")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
HERE = os.path.dirname(os.path.abspath(__file__))
EXIT = re.compile(r"exited with code (\d+)")

KINDS = [
    ("patch_tool", re.compile(r"^\s*apply_patch\b|\*\*\* Begin Patch")),
    ("read", re.compile(r"\bGet-Content\b|\bcat \b|\brg \b|\bls\b|\bGet-ChildItem\b")),
    ("verify", re.compile(r"run\.sh|python -m unittest|pytest")),
    ("write", re.compile(r"Set-Content|Out-File|Add-Content")),
]


def demoj(s):
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


def kind_of(cmd):
    for name, rx in KINDS:
        if rx.search(cmd):
            return name
    return "other"


def session_of(task_id):
    p = os.path.join(HOME, ".dsh/maestro/tasks", task_id + ".json")
    if not os.path.exists(p):
        return None
    d = json.load(io.open(p, encoding="utf-8"))
    txt = " ".join((e.get("text") or "") for e in d.get("events", []))
    m = re.search(r"codex session:\s*([0-9a-f-]{36})", txt)
    return m.group(1) if m else None


def rollout(sid):
    hits = glob.glob(os.path.join(HOME, ".codex/sessions/*/*/*/rollout-*%s.jsonl" % sid))
    for f in glob.glob(os.path.join(HOME, ".codex/sessions/*/*/*/rollout-*.jsonl")):
        if sid in f:
            hits.append(f)
    return sorted(set(hits))[0] if hits else None


def scan(path):
    calls, outs, customs = {}, {}, []
    for line in io.open(path, encoding="utf-8"):
        try:
            e = json.loads(line)
        except Exception:
            continue
        if e.get("type") != "response_item":
            continue
        p = e.get("payload") or {}
        t = p.get("type")
        if t == "function_call":
            calls[p.get("call_id")] = p.get("arguments") or ""
        elif t == "function_call_output":
            outs[p.get("call_id")] = demoj(p.get("output") or "")
        elif t == "custom_tool_call":
            customs.append({"name": p.get("name"), "input": p.get("input") or ""})
    shells = []
    for cid, raw in calls.items():
        cmd = raw
        try:
            cmd = json.loads(raw).get("cmd", raw)
        except Exception:
            pass
        out = outs.get(cid, "")
        m = EXIT.search(out)
        shells.append({"kind": kind_of(cmd), "cmd": cmd,
                       "exit": int(m.group(1)) if m else None})
    usage = {}
    for line in io.open(path, encoding="utf-8"):
        try:
            e = json.loads(line)
        except Exception:
            continue
        p = e.get("payload") or {}
        if p.get("type") == "token_count":
            info = p.get("info") or {}
            tot = info.get("total_token_usage")
            if tot:
                usage = tot
    return shells, customs, usage


def main():
    rounds = json.load(io.open(os.path.join(HERE, "shell_rounds.json"), encoding="utf-8"))
    r1 = {}
    for task, rs in rounds.items():
        for row in rs:
            if row.get("shell") == "pwsh":
                r1[task] = row
    # round-3 task ids come from ./round3_ids.json so reruns stay reproducible
    ids = json.load(io.open(os.path.join(HERE, "round3_ids.json"), encoding="utf-8"))

    out = []
    for task in TASKS:
        sid = ids.get(task)
        if not sid:
            print("!! no round-3 session for", task)
            continue
        f = rollout(sid)
        if not f:
            print("!! rollout missing for", task, sid)
            continue
        shells, customs, usage = scan(f)
        bad = [s for s in shells if s["exit"] not in (0, None)]
        out.append({
            "task": task,
            "session": sid,
            "shell_calls": len(shells),
            "shell_failed": len(bad),
            "patch_tool_calls": len([c for c in customs if c["name"] == "apply_patch"]),
            "kinds": {k: len([s for s in shells if s["kind"] == k])
                      for k in ("read", "verify", "write", "other")},
            "input_tokens": usage.get("input_tokens"),
            "cached_input": usage.get("cached_input_tokens"),
            "output_tokens": usage.get("output_tokens"),
            "failures": [{"kind": s["kind"], "exit": s["exit"]} for s in bad],
        })

    json.dump(out, io.open(os.path.join(HERE, "codex_round3.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    print(f"{'task':14s} {'shell':>6s} {'fail':>5s} {'patch_tool':>11s} {'out_tok':>8s}")
    tf = ts = 0
    pt = 0
    for r in out:
        print(f"{r['task']:14s} {r['shell_calls']:6d} {r['shell_failed']:5d} "
              f"{r['patch_tool_calls']:11d} {r['output_tokens'] or 0:8d}")
        tf += r["shell_failed"]
        ts += r["shell_calls"]
        pt += r["patch_tool_calls"]
    print(f"\ntotal: shell {ts}, failed {tf} ({tf / ts:.0%}), "
          f"native apply_patch calls {pt}")
    print("round2 for comparison: shell 88, failed 30 (34%), 0 native patch calls")


if __name__ == "__main__":
    sys.exit(main())
