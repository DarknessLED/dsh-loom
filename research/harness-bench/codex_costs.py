"""Per-cell cost/token telemetry from the CLI's OWN session logs (no maestro stats).

The maestro task record's `stats` block is empty for the codex arm (the CLI does
not report usage back), so every token figure for codex has to come from the
codex rollout JSONL, which carries cumulative `token_usage_record` /
`token_count` entries. Same idea for cc: the claude-code stream-json transcript
records assistant usage per message.

    codex : ~/.codex/sessions/<Y>/<M>/<D>/rollout-*.jsonl
    cc    : ~/.claude/projects/<slug>/<session>.jsonl   (+ maestro task json)

Reads shell_rounds.json only to map task_id -> (task, round, shell).
"""
import glob, io, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]


def sessions_of(day="2026/11/27"):
    out = {}
    for f in glob.glob(os.path.join(HOME, ".codex/sessions", day, "rollout-*.jsonl")):
        sid = None
        for line in io.open(f, encoding="utf-8"):
            try:
                e = json.loads(line)
            except Exception:
                continue
            if e.get("type") == "session_meta":
                sid = (e.get("payload") or {}).get("id")
                break
        if sid:
            out[sid] = f
    return out


def totals(path):
    """Last cumulative token_usage_record; also count tool calls by name."""
    last, tools, calls = {}, {}, 0
    for line in io.open(path, encoding="utf-8"):
        try:
            e = json.loads(line)
        except Exception:
            continue
        p = e.get("payload") or {}
        if p.get("type") == "token_count":
            last = (p.get("info") or {}).get("total_token_usage") or last
        elif e.get("type") == "token_usage_record":
            last = {k: (p.get(k) if p.get(k) is not None else last.get(k))
                    for k in ("input_tokens", "cached_input_tokens", "output_tokens")}
            if p.get("total_usage"):
                last = p["total_usage"]
        elif e.get("type") == "response_item" and p.get("type") == "function_call":
            calls += 1
            tools[p.get("name")] = tools.get(p.get("name"), 0) + 1
    return {"input_tokens": last.get("input_tokens"),
            "cached_input_tokens": last.get("cached_input_tokens"),
            "output_tokens": last.get("output_tokens"),
            "function_calls": calls, "tools": tools}


def demoj(s):
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


def codex_ids():
    """task_id -> codex rollout uuid.

    The maestro record's own `sessionId` is dsh's id, not codex's; the real
    codex thread id only appears in a note event ("codex session: <uuid>").
    """
    out = {}
    for f in glob.glob(os.path.join(HOME, ".dsh/maestro/tasks/task-*.json")):
        try:
            d = json.load(io.open(f, encoding="utf-8"))
        except Exception:
            continue
        for e in d.get("events", []):
            m = re.search(r"codex session:\s*([0-9a-f-]{36})", demoj(e.get("text") or ""))
            if m:
                out[d["id"]] = m.group(1)
                break
    return out


if __name__ == "__main__":
    rounds = json.load(io.open(os.path.join(HERE, "shell_rounds.json"), encoding="utf-8"))
    by_sid = {}
    for task, rows in rounds.items():
        for i, r in enumerate(rows, 1):
            by_sid[r["task_id"]] = (task, i, r["shell"], r)
    ids = codex_ids()
    sess = sessions_of()
    rows = []
    for task_id, sid in ids.items():
        if task_id not in by_sid or sid not in sess:
            continue
        task, rnd, shell, r = by_sid[task_id]
        t = totals(sess[sid])
        rows.append({"task": task, "round": rnd, "shell": shell,
                     "wall_s": r["wall_s"], "tool_calls": r["tool_calls"],
                     "write_attempts": r["write_attempts"],
                     "verify_calls": r["verify_calls"],
                     "input_tokens": t["input_tokens"],
                     "cached_input_tokens": t["cached_input_tokens"],
                     "output_tokens": t["output_tokens"],
                     "function_calls": t["function_calls"],
                     "session": sid})
    rows.sort(key=lambda r: (TASKS.index(r["task"]), r["round"]))
    io.open(os.path.join(HERE, "codex_costs.json"), "w", encoding="utf-8",
            newline="\n").write(json.dumps(rows, ensure_ascii=False, indent=1))
    print(f"{'task':14s} {'r':2s} {'shell':11s} {'wall':>6s} {'in':>8s} {'cached':>8s} "
          f"{'out':>6s} {'funcs':>5s}")
    for r in rows:
        print(f"{r['task']:14s} {r['round']:<2d} {r['shell']:11s} {r['wall_s']:6.1f} "
              f"{str(r['input_tokens']):>8s} {str(r['cached_input_tokens']):>8s} "
              f"{str(r['output_tokens']):>6s} {r['function_calls']:5d}")
    for shell in ("powershell", "pwsh"):
        sub = [r for r in rows if r["shell"] == shell]
        if not sub:
            continue
        print(f"  {shell:11s} n={len(sub):2d} "
              f"in={sum(r['input_tokens'] or 0 for r in sub):7d} "
              f"cached={sum(r['cached_input_tokens'] or 0 for r in sub):7d} "
              f"out={sum(r['output_tokens'] or 0 for r in sub):6d}")
