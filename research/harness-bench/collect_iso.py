"""Telemetry for the ISOLATED rerun (out-of-tree cells under C:\\hb3).

dsh arm  : matched by the session's working-directory/change event (cell path),
           not by cwd header (subagent sessions all start in C:\\Projects\\RSI).
cc/codex : matched by the maestro task record's cwd.
"""
import glob, io, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
sys.path.insert(0, HERE)
from read_session import load

TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
ISO = re.compile(r"hb3[\\/]+runs[\\/]+(dsh|cc|codex)[\\/]+(t\d_[a-z]+)", re.I)
VERIFY = re.compile(r"run\.sh|unittest|pytest")


def cell(path):
    m = ISO.search(path or "")
    return (m.group(1), m.group(2)) if m else (None, None)


def demoj(s):
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


def classify(text, arm):
    PATCH = ("*** Begin Patch", "Set-Content", "Out-File", "Add-Content",
             "apply_patch", "New-Item", ">>", ">")
    RUN = ("python ", "py ", "run.sh", "pytest", "unittest")
    READ = ("Get-Content", "Get-ChildItem", "Select-String", "cat ", "type ",
            "ls ", "rg ", "grep ", "head ")
    if arm != "codex":
        m = re.match(r"\s*([A-Za-z_][\w.-]*)", text)
        return m.group(1) if m else "?"
    # A heredoc redirection (`cat > f.py <<'EOF'`) LOOKS like a read because the
    # word "cat" is there; check for the redirect first, and only when it targets
    # a source file (a bare `>` inside a grep/compare must not count).
    if "cat >" in text or re.search(r">\s*[\w./\\-]+\.(py|sh|toml|json|md)", text):
        return "write/patch"
    if any(k in text for k in PATCH):
        return "write/patch"
    if any(k in text for k in RUN):
        return "run"
    if any(k in text for k in READ):
        return "read"
    return "shell-other"


def shell_of(text, arm):
    """Which host shell the codex arm actually spawned (the PowerShell-7 question)."""
    if arm != "codex":
        return None
    for name in ("pwsh.exe", "powershell.exe"):
        if name in text:
            return name
    return None


def from_maestro(rows):
    # `glob` order is filesystem order, not time order: an OLD cell run from an
    # earlier round sits next to today's, and "last one wins" would silently
    # report yesterday's shell and timings. Keep the newest startedAt per cell.
    newest = {}
    for f in glob.glob(os.path.join(HOME, ".dsh/maestro/tasks/task-*.json")):
        try:
            d = json.load(io.open(f, encoding="utf-8"))
        except Exception:
            continue
        arm, task = cell(d.get("cwd", ""))
        if not arm or not task or d.get("phase") != "done" or arm == "dsh":
            continue
        key = (arm, task)
        if key in newest and (d.get("startedAt") or 0) <= (newest[key].get("startedAt") or 0):
            continue
        newest[key] = d
    for (arm, task), d in newest.items():
        st = d.get("stats") or {}
        raw = [demoj(e.get("text", "")) for e in d.get("events", []) if e.get("kind") == "tool"]
        tools = []
        for t in raw:
            if not tools or tools[-1] != t:      # maestro logs each tool twice
                tools.append(t)
        names = [classify(t, arm) for t in tools]
        shells = {}
        for t in tools:
            s = shell_of(t, arm)
            if s:
                shells[s] = shells.get(s, 0) + 1
        rows[(arm, task)] = {
            "arm": arm, "task": task, "source": "maestro-task",
            "wall_s": round((d["endedAt"] - d["startedAt"]) / 1000, 1),
            "output_tokens": st.get("outputTokens"),
            "input_tokens": st.get("inputTokens"),
            "cached_input": st.get("cachedInputTokens"),
            "turns": st.get("turns"),
            "tool_calls": len(tools),
            "tool_names": names,
            "shells": shells,
            "edit_calls": sum(1 for n in names if n in ("Write", "Edit", "write", "edit", "write/patch")),
            "verify_calls": sum(1 for t in tools if VERIFY.search(t)),
            "task_id": d["id"], "model": d.get("model"),
        }


def from_sessions(rows):
    for p in glob.glob(os.path.join(HOME, ".dsh/sessions/*/*/session.v4.jsonl.zstd")):
        try:
            ev = load(p)
        except Exception:
            continue
        if len(ev) < 5 or ev[0].get("origin") != "subagent":
            continue
        arm = task = None
        for e in ev:
            if e.get("type") == "working-directory/change":
                a, t = cell((e.get("data") or {}).get("cwd", ""))
                if a:
                    arm, task = a, t
                    break
        if arm != "dsh" or not task:
            continue
        tin = tout = cached = 0
        turns = 0
        model_calls = 0
        tools, verify = [], 0
        t0 = t1 = None
        dashed = False
        for e in ev:
            ty, dd = e.get("type"), e.get("data") or {}
            if ty == "tool/call":
                nm = dd.get("name")
                tools.append(nm)
                if VERIFY.search(dd.get("arguments") or ""):
                    verify += 1
                if nm == "ops_bash" and "cd .." in (dd.get("arguments") or ""):
                    dashed = True
            elif ty == "turn/start":
                turns += 1
                t0 = t0 or e.get("time")
            elif ty == "turn/end":
                t1 = e.get("time")
            elif ty == "assistant/message":
                # 一次 assistant/message = 一次模型调用；turn/start 在这套日志里每格只有 1 个，
                # 不能拿来算「每步上下文」。
                model_calls += 1
                u = e.get("usage") or (dd.get("usage") or {})
                tin += u.get("inputTokens") or 0
                tout += u.get("outputTokens") or 0
                cached += u.get("cacheReadTokens") or 0
        rows[("dsh", task)] = {
            "arm": "dsh", "task": task, "source": "session-log",
            "wall_s": round((t1 - t0) / 1000, 1) if t0 and t1 else None,
            "output_tokens": tout or None, "input_tokens": tin or None,
            "cached_input": cached or None, "turns": turns,
            "model_calls": model_calls,
            "tool_calls": len([t for t in tools if t]),
            "tool_names": [t for t in tools if t],
            "edit_calls": sum(1 for t in tools if t in ("write", "edit")),
            "verify_calls": verify,
            "escaped_parent": dashed,
            "session": ev[0].get("id"),
            "model": (next((e for e in ev if e.get("type") == "subagent/descriptor"), {})
                      .get("data") or {}).get("agentModel"),
        }


if __name__ == "__main__":
    rows = {}
    from_sessions(rows)
    from_maestro(rows)
    order = {t: i for i, t in enumerate(TASKS)}
    out = {"tasks": TASKS,
           "rows": [v for _, v in sorted(rows.items(), key=lambda kv: (order[kv[0][1]], kv[0][0]))]}
    io.open(os.path.join(HERE, "telemetry_iso.json"), "w", encoding="utf-8", newline="\n").write(
        json.dumps(out, ensure_ascii=False, indent=1))
    print("rows:", len(rows))
    for t in TASKS:
        for arm in ("dsh", "cc", "codex"):
            r = rows.get((arm, t))
            if not r:
                print(f"  {t:14s} {arm:6s} MISSING")
                continue
            print(f"  {t:14s} {arm:6s} {str(r['wall_s']):>7s}s tools={r['tool_calls']:>2} "
                  f"edit={r['edit_calls']:>2} verify={r['verify_calls']:>2} "
                  f"out={r['output_tokens']} turns={r['turns']}")
