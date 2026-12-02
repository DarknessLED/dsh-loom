"""Did PowerShell 7 actually fix the codex-arm problems? Command-level evidence.

For each cell round, read the codex rollout and classify every function call,
then count how many of them FAILED (the rollout records the tool's exit code in
the `function_call_output` payload). That failure rate is the thing the user
claimed would drop with a newer PowerShell, so it is measured, not asserted.
"""
import glob, io, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
EXIT = re.compile(r"exited with code (\d+)")
KINDS = [
    ("apply_patch", re.compile(r"\*\*\* Begin Patch|--codex-run-as-apply-patch")),
    ("bash_heredoc", re.compile(r"<<\s*'?\"?EOF")),
    ("ps_write", re.compile(r"Set-Content|Out-File|Add-Content")),
    ("verify", re.compile(r"run\.sh|python -m unittest|pytest")),
    ("read", re.compile(r"\bGet-Content\b|\bcat \b|\brg \b|\bgrep \b|\bls\b|\bdir\b")),
]


def demoj(s):
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


def codex_ids():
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


def rollouts():
    out = {}
    for f in glob.glob(os.path.join(HOME, ".codex/sessions/*/*/*/rollout-*.jsonl")):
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


def kind_of(cmd):
    for name, rx in KINDS:
        if rx.search(cmd):
            return name
    return "other"


def scan(path):
    calls, outs = {}, {}
    for line in io.open(path, encoding="utf-8"):
        try:
            e = json.loads(line)
        except Exception:
            continue
        p = e.get("payload") or {}
        if e.get("type") != "response_item":
            continue
        if p.get("type") == "function_call":
            calls[p.get("call_id")] = p.get("arguments") or ""
        elif p.get("type") == "function_call_output":
            outs[p.get("call_id")] = demoj(p.get("output") or "")
    rows = []
    for cid, raw in calls.items():
        cmd = raw
        try:
            cmd = json.loads(raw).get("cmd", raw)
        except Exception:
            pass
        out = outs.get(cid, "")
        m = EXIT.search(out)
        rows.append({"kind": kind_of(cmd), "cmd": cmd,
                     "exit": int(m.group(1)) if m else None,
                     "patch_error": "PATCH" in out or "End Patch" in out})


    return rows


if __name__ == "__main__":
    rounds = json.load(io.open(os.path.join(HERE, "shell_rounds.json"), encoding="utf-8"))
    by_id = {}
    for task, rs in rounds.items():
        for i, r in enumerate(rs, 1):
            by_id[r["task_id"]] = (task, i, r["shell"])
    ids, sess = codex_ids(), rollouts()
    per_round = {}
    detail = []
    for tid, sid in ids.items():
        if tid not in by_id or sid not in sess:
            continue
        task, rnd, shell = by_id[tid]
        rows = scan(sess[sid])
        per_round.setdefault((rnd, shell), []).extend(rows)
        detail.append({"task": task, "round": rnd, "shell": shell, "calls": rows})

    io.open(os.path.join(HERE, "codex_commands.json"), "w", encoding="utf-8",
            newline="\n").write(json.dumps(detail, ensure_ascii=False, indent=1))

    print(f"{'round':6s} {'shell':11s} {'calls':>6s} {'failed':>7s} {'rate':>7s} "
          f"{'patch_err':>10s}")
    for (rnd, shell), rows in sorted(per_round.items()):
        n = len(rows)
        bad = sum(1 for r in rows if r["exit"] not in (0, None))
        perr = sum(1 for r in rows if r["patch_error"])
        print(f"r{rnd:<5d} {shell:11s} {n:6d} {bad:7d} {bad / n:6.0%} {perr:10d}")

    print("\nfailures by command kind:")
    for (rnd, shell), rows in sorted(per_round.items()):
        agg = {}
        for r in rows:
            a = agg.setdefault(r["kind"], [0, 0])
            a[0] += 1
            if r["exit"] not in (0, None):
                a[1] += 1
        bits = " ".join(f"{k}={v[1]}/{v[0]}" for k, v in sorted(agg.items()))
        print(f"  r{rnd} {shell:11s} {bits}")
