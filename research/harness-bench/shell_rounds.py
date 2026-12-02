"""Round-1 (Windows PowerShell 5.1) vs round-2 (PowerShell 7.7) for the codex arm.

Both rounds ran the same 8 tasks in the same isolated cells (C:\\hb3\\runs\\codex),
same model (open-design::deepseek-v4.1-flash), same maestro settings. The only
change is which `powershell` codex resolved on PATH, so the delta is the shell.

Writes shell_rounds.json and prints the comparison table.
"""
import glob, io, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
CELL = re.compile(r"hb3[\\/]+runs[\\/](codex)[\\/]+(t\d_[a-z]+)", re.I)
WRITE = ("cat >", "*** Begin Patch", "apply_patch", "Set-Content", "Out-File",
         "Add-Content", "New-Item", ">>")
VERIFY = re.compile(r"run\.sh|python -m unittest|pytest")
PATCH_FAIL = re.compile(r"requires a UTF-8 PATCH|ParserError|缺少文件规范|"
                        r"最后一行|last line", re.I)


def demoj(s):
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


def load():
    """Newest finished record per cell, with the shell it actually spawned."""
    cells = {}
    for f in glob.glob(os.path.join(HOME, ".dsh/maestro/tasks/task-*.json")):
        try:
            d = json.load(io.open(f, encoding="utf-8"))
        except Exception:
            continue
        m = CELL.search(d.get("cwd") or "")
        if not m or d.get("phase") != "done" or not d.get("startedAt"):
            continue
        cells.setdefault(m.group(2), []).append(d)
    for task in cells:
        cells[task].sort(key=lambda d: d["startedAt"])
    return cells


def measure(d):
    tools, seen_last = [], None
    for e in d.get("events", []):
        if e.get("kind") != "tool":
            continue
        t = demoj(e.get("text") or "")
        if t != seen_last:                      # maestro logs each call twice
            tools.append(t)
            seen_last = t
    shell = "pwsh" if any("pwsh.exe" in t for t in tools) else "powershell"
    st = d.get("stats") or {}
    return {
        "task_id": d["id"],
        "started": d["startedAt"],
        "shell": shell,
        "wall_s": round((d["endedAt"] - d["startedAt"]) / 1000, 1),
        "tool_calls": len(tools),
        "write_attempts": sum(1 for t in tools if any(w in t for w in WRITE)),
        "verify_calls": sum(1 for t in tools if VERIFY.search(t)),
        "patch_failures": sum(1 for e in d.get("events", [])
                              if e.get("kind") == "thinking"
                              and PATCH_FAIL.search(demoj(e.get("text") or ""))),
        "output_tokens": st.get("outputTokens"),
        "input_tokens": st.get("inputTokens"),
        "commands": tools,
    }


if __name__ == "__main__":
    cells = load()
    out = {}
    for task in TASKS:
        runs = [measure(d) for d in cells.get(task, [])]
        out[task] = runs
    io.open(os.path.join(HERE, "shell_rounds.json"), "w", encoding="utf-8",
            newline="\n").write(json.dumps(out, ensure_ascii=False, indent=1))

    print(f"{'task':14s} {'round':5s} {'shell':10s} {'wall':>6s} {'tools':>5s} "
          f"{'write':>5s} {'verify':>6s} {'out_tok':>7s}")
    for task in TASKS:
        for i, r in enumerate(out[task], 1):
            print(f"{task:14s} r{i:<4d} {r['shell']:10s} {r['wall_s']:6.1f} "
                  f"{r['tool_calls']:5d} {r['write_attempts']:5d} "
                  f"{r['verify_calls']:6d} {str(r['output_tokens']):>7s}")

    print("\nsum by shell:")
    for shell in ("powershell", "pwsh"):
        rows = [r for t in out for r in out[t] if r["shell"] == shell]
        if not rows:
            continue
        # only the rounds in this comparison matter; both cover the same 8 tasks
        print(f"  {shell:11s} n={len(rows):2d} wall={sum(r['wall_s'] for r in rows):7.1f}s "
              f"tools={sum(r['tool_calls'] for r in rows):4d} "
              f"write={sum(r['write_attempts'] for r in rows):3d} "
              f"verify={sum(r['verify_calls'] for r in rows):3d} "
              f"out={sum(r['output_tokens'] or 0 for r in rows):6d}")
