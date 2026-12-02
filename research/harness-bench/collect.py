"""Collect harness telemetry for every arm/task into telemetry.json.

Two sources:
  * maestro task records  -> cc / codex arms (~/.dsh/maestro/tasks/task-*.json)
  * dsh session logs      -> dsh arm       (~/.dsh/sessions/*/*/session.v4.jsonl.zstd)
"""
import glob, io, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
sys.path.insert(0, HERE)
from read_session import load

TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]


def demojibake(s):
    if not s:
        return s
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


READ_HINT = ("Get-Content", "Get-ChildItem", "Select-String", "cat ", "head ", "type ", "dir ",
             "ls ", "rg ", "grep ", "Test-Path", "Resolve-Path")
PATCH_HINT = ("*** Begin Patch", "Set-Content", "Out-File", "Add-Content", "apply_patch",
              ">>", "New-Item")
RUN_HINT = ("python ", "py ", "sh run.sh", "run.sh", "pytest", "unittest", "npm ", "node ")


def classify(text, cli):
    """Best-effort semantic bucket for one tool call."""
    if cli != "codex":
        m = re.match(r"\s*([A-Za-z_][\w.-]*)", text)
        return m.group(1) if m else "?"
    if any(k in text for k in PATCH_HINT):
        return "write/patch"
    if any(k in text for k in RUN_HINT):
        return "run"
    if any(k in text for k in READ_HINT):
        return "read"
    return "shell-other"


def bench_cell(cwd):
    m = re.search(r"harness-bench[\\/]+runs[\\/]+(dsh|cc|codex)[\\/]+(t\d_[a-z]+)", cwd or "")
    return (m.group(1), m.group(2)) if m else (None, None)


# --------------------------------------------------------------- maestro arms
def maestro_rows(rows):
    for f in glob.glob(os.path.join(HOME, ".dsh/maestro/tasks/task-*.json")):
        try:
            d = json.load(io.open(f, encoding="utf-8"))
        except Exception:
            continue
        arm, task = bench_cell(d.get("cwd", ""))
        if not arm or not task or d.get("phase") != "done":
            continue
        st = d.get("stats") or {}
        # maestro emits the SAME tool line twice (once when the call starts, once
        # when it settles), so de-duplicate consecutive repeats -- otherwise every
        # arm's tool-call count is inflated by exactly 2x.
        raw = [demojibake(e.get("text", "")) for e in d.get("events", []) if e.get("kind") == "tool"]
        tools = []
        for t in raw:
            if not tools or tools[-1] != t:
                tools.append(t)
        names = []
        for t in tools:
            names.append(classify(t or "", d.get("cli")))
        rows[(arm, task)] = {
            "arm": arm, "task": task,
            "wall_s": round((d["endedAt"] - d["startedAt"]) / 1000, 1),
            "agent_s": round((st.get("cliDurationMs") or 0) / 1000, 1),
            "input_tokens": st.get("inputTokens"),
            "cached_input": st.get("cachedInputTokens"),
            "output_tokens": st.get("outputTokens"),
            "turns": st.get("turns"),
            "tool_calls": len(tools),
            "tool_names": names,
            "cost_usd": st.get("costUsd"),
            "session": st.get("sessionRef"),
            "task_id": d["id"],
            "model": d.get("model"),
        }


# ------------------------------------------------------------------ dsh arm
LABEL_RE = re.compile(r"^dsh harness (t\d) (\w+)$")


def dsh_rows(rows):
    for p in glob.glob(os.path.join(HOME, ".dsh/sessions", "*", "*", "session.v4.jsonl.zstd")):
        try:
            ev = load(p)
        except Exception:
            continue
        if len(ev) < 5:
            continue
        head = ev[0]
        if head.get("origin") != "subagent":
            continue
        label = None
        for e in ev:
            if e.get("type") == "subagent/descriptor":
                label = (e.get("data") or {}).get("label")
                break
        m = LABEL_RE.match((label or "").strip())
        if not m:
            continue
        task = next((t for t in TASKS if t.startswith(m.group(1) + "_")), None)
        if not task:
            continue
        tools, tin, tout, tcached, turns, t0, t1 = [], 0, 0, 0, 0, None, None
        for e in ev:
            ty = e.get("type")
            d = e.get("data") or {}
            if ty == "tool/call":
                tools.append(d.get("name"))
            elif ty == "turn/start":
                turns += 1
                t0 = t0 or e.get("time")
            elif ty == "turn/end":
                t1 = e.get("time")
            elif ty == "assistant/message":
                u = d.get("usage") or {}
                tin += u.get("inputTokens") or 0
                tout += u.get("outputTokens") or 0
                tcached = max(tcached, u.get("cacheReadTokens") or 0)
        rows[("dsh", task)] = {
            "arm": "dsh", "task": task,
            "wall_s": round(((t1 or 0) - (t0 or 0)) / 1000, 1) if t0 and t1 else None,
            "agent_s": round(((t1 or 0) - (t0 or 0)) / 1000, 1) if t0 and t1 else None,
            "input_tokens": tin or None,
            "cached_input": tcached or None,
            "output_tokens": tout or None,
            "turns": turns,
            "tool_calls": len([t for t in tools if t]),
            "tool_names": [t for t in tools if t],
            "session": head.get("id"),
            "model": (next((e for e in ev if e.get("type") == "subagent/descriptor"), {})
                      .get("data") or {}).get("agentModel"),
        }


if __name__ == "__main__":
    rows = {}
    dsh_rows(rows)
    maestro_rows(rows)
    out = {"tasks": TASKS, "rows": [v for k, v in sorted(rows.items(), key=lambda kv: (TASKS.index(kv[0][1]), kv[0][0]))]}
    io.open(os.path.join(HERE, "telemetry.json"), "w", encoding="utf-8", newline="\n").write(
        json.dumps(out, ensure_ascii=False, indent=1))
    print("rows:", len(rows))
    for k, v in sorted(rows.items(), key=lambda kv: (TASKS.index(kv[0][1]), kv[0][0])):
        print(f"{k[1]:15s} {k[0]:6s} wall={v['wall_s']:>6} s tools={v['tool_calls']:>3} "
              f"out={v['output_tokens']:>6} turns={v['turns']}")
