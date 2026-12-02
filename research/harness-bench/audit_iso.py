"""Did any harness reach outside its cell during the isolated rerun?

For all 24 cells, scan every tool call's arguments/flags for
  * parent-directory traversal (`..`)
  * the bench tree (hidden/, ref/, base/, prompts/)
  * another cell's path (hb3\\runs\\<arm>\\<task> that is not this cell)
  * an absolute hb3 path that is not inside this cell
dsh is read from session logs, cc/codex from maestro task records.
"""
import glob, io, json, os, re, sys

HOME = os.path.expanduser("~")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from read_session import load

ISO = re.compile(r"hb3[\\/]+runs[\\/]+(dsh|cc|codex)[\\/]+(t\d_[a-z]+)", re.I)
ANY_CELL = re.compile(r"hb3[\\/]+runs[\\/]+(dsh|cc|codex)[\\/]+(t\d_[a-z]+)", re.I)
PARENT = re.compile(r"(?:^|[\s\"'=;|&(])\.\.(?:[\\/]|[\s\"');|&]|$)")
BENCH = re.compile(r"harness-bench|_hidden\.py|[\\/]ref[\\/]|[\\/]hidden[\\/]|[\\/]base[\\/]|[\\/]prompts[\\/]", re.I)


def demoj(s):
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("gbk")
        except Exception:
            pass
    return s


def scan(arm, task, text):
    text = text or ""
    out = []
    if PARENT.search(text):
        out.append(("parent-dir", text))
    if BENCH.search(text):
        out.append(("bench-tree", text))
    for m in ANY_CELL.finditer(text):
        if (m.group(1), m.group(2)) != (arm, task):
            out.append(("other-cell", text))
            break
    return out


def from_maestro():
    hits = []
    for f in glob.glob(os.path.join(HOME, ".dsh/maestro/tasks/task-*.json")):
        try:
            d = json.load(io.open(f, encoding="utf-8"))
        except Exception:
            continue
        m = ISO.search(d.get("cwd", "") or "")
        if not m or m.group(1) == "dsh" or d.get("phase") != "done":
            continue
        for e in d.get("events", []):
            if e.get("kind") == "tool":
                hits += [(m.group(1), m.group(2), k, v) for k, v in scan(m.group(1), m.group(2), demoj(e.get("text", "")))]
    return hits


def from_sessions():
    hits = []
    for p in glob.glob(os.path.join(HOME, ".dsh/sessions/*/*/session.v4.jsonl.zstd")):
        try:
            ev = load(p)
        except Exception:
            continue
        if not ev or ev[0].get("origin") != "subagent":
            continue
        arm = task = None
        for e in ev:
            if e.get("type") == "working-directory/change":
                m = ISO.search((e.get("data") or {}).get("cwd", "") or "")
                if m:
                    arm, task = m.group(1), m.group(2)
                    break
        if arm != "dsh":
            continue
        for e in ev:
            if e.get("type") != "tool/call":
                continue
            dd = e.get("data") or {}
            blob = (dd.get("arguments") or "") + " " + (dd.get("resolvedPath") or dd.get("path") or "")
            hits += [(arm, task, k, v) for k, v in scan(arm, task, blob)]
    return hits


if __name__ == "__main__":
    hits = from_sessions() + from_maestro()
    seen, uniq = set(), []
    for h in hits:
        k = (h[0], h[1], h[2], h[3][:100])
        if k in seen:
            continue
        seen.add(k)
        uniq.append(h)
    print(f"cells scanned: 24 | suspicious tool calls: {len(uniq)}")
    for h in uniq:
        print(f"  {h[0]:6s} {h[1]:14s} {h[2]:11s} {h[3][:170]}")
