"""Check every measured run for out-of-tree access (refs / hidden tests / parent dirs)."""
import glob, io, json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from read_session import load

HOME = os.path.expanduser("~")
TASKS = ["t1_bugfix", "t2_feature", "t3_refactor", "t4_bugfix",
         "t5_refactor", "t6_regression", "t7_contract", "t8_debug"]
PAT = re.compile(r"cd \.\.|\.\./\.\.|hidden[\\/]|ref[\\/]t\d|harness-bench[\\/](hidden|ref|base|prompts)|"
                 r"t\d_[a-z]+_hidden")


def demoj(s):
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


def maestro(cli):
    out = {}
    for f in glob.glob(os.path.join(HOME, ".dsh/maestro/tasks/task-*.json")):
        d = json.load(io.open(f, encoding="utf-8"))
        m = re.search(r"harness-bench[\\/]+runs[\\/]+(cc|codex)[\\/]+(t\d_[a-z]+)", d.get("cwd", ""))
        if not m or d.get("phase") != "done" or m.group(1) != ("claude" if cli == "cc" else cli):
            continue
        seen = []
        for e in d.get("events", []):
            if e.get("kind") != "tool":
                continue
            t = demoj(e.get("text", ""))
            if t not in seen:
                seen.append(t)
        out[m.group(2)] = [t for t in seen if PAT.search(t)]
    return out


def cctranscript():
    out = {}
    for d in glob.glob(os.path.join(HOME, ".claude/projects/C--Projects-RSI-research-harness-bench-runs-cc-*")):
        task = d.rsplit("cc-", 1)[-1].replace("-", "_", 1)
        task = re.sub(r"^(t\d)-", r"\1_", task)
        hits = []
        for f in glob.glob(os.path.join(d, "*.jsonl")):
            for line in io.open(f, encoding="utf-8"):
                try:
                    r = json.loads(line)
                except Exception:
                    continue
                if r.get("type") != "assistant":
                    continue
                for b in (r.get("message") or {}).get("content", []) or []:
                    if b.get("type") == "tool_use":
                        blob = json.dumps(b.get("input", {}), ensure_ascii=False)
                        if PAT.search(blob):
                            hits.append(f"{b.get('name')}: {blob[:160]}")
        out[task] = hits
    return out


def dsh_sessions():
    out = {}
    for p in glob.glob(os.path.join(HOME, ".dsh/sessions/*/*/session.v4.jsonl.zstd")):
        try:
            ev = load(p)
        except Exception:
            continue
        if len(ev) < 5 or ev[0].get("origin") != "subagent":
            continue
        lab = None
        for e in ev:
            if e.get("type") == "subagent/descriptor":
                lab = (e.get("data") or {}).get("label")
                break
        m = re.match(r"^dsh harness (t\d) (\w+)$", (lab or "").strip())
        if not m:
            continue
        task = next((t for t in TASKS if t.startswith(m.group(1) + "_")), None)
        hits = []
        for e in ev:
            if e.get("type") != "tool/call":
                continue
            a = (e.get("data") or {}).get("arguments") or ""
            if PAT.search(a):
                hits.append(a[:160])
        out[task] = hits
    return out


if __name__ == "__main__":
    res = {"dsh": dsh_sessions(), "cc": cctranscript(), "codex": maestro("codex")}
    for arm, d in res.items():
        print(f"### {arm}")
        for t in TASKS:
            h = d.get(t, [])
            flag = "LEAK?" if h else "clean"
            print(f"  {t:15s} {flag:6s} {len(h)}")
            for x in h[:3]:
                print("      ", x)
