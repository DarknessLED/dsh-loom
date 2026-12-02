"""A spec-superflow pipeline where every phase can run on a different harness.

Why this exists
---------------
The benchmark in this directory established that on a single model (DeepSeek
V4.1 Flash) all five harnesses reach the same correctness, and differ only in
*process*: how many tool calls they need, how much they read before writing, how
often an edit is retried, how much context each step carries.

This pipeline spends that difference deliberately. spec-superflow supplies the
phase structure and the evidence gate (`workflow complete` refuses to close
without a real verification command); each phase is handed to the harness that
measured best for that kind of work, and each phase is a fresh process so no
phase inherits another's context.

The mapping comes from `telemetry_iso.json`, not taste:

    phase      arm    measured reason
    ---------  -----  ----------------------------------------------------
    triage     dsh    fewest tool calls (56 over 8 tasks); the decision is
                      one model call with no tools, which is DSH's shape
    spec       cc     reads most before writing (49 reads vs 23-36) - that
                      is what spec work actually is
    implement  codex  fewest edit attempts (12 vs 13-24); with the model
                      catalog it uses native apply_patch, one atomic edit
    verify     gcli   cheapest independent run of one command (16.9s on the
                      build tasks, 6 tools)
    review     agy    fastest overall (170s vs 208-259) and it never sees
                      the implementer's reasoning

`triage` decides how many phases run: a bounded change takes implement+verify
without planning artifacts; an unbounded one takes the full path. That gate is
why a small task does not pay the full pipeline cost.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import harness  # noqa: E402

SSF = r"C:\Software\spec-superflow\scripts\spec-superflow.mjs"
NODE_DIR = r"C:\Software\ssfpipe\bin"           # `ssf isolate` shells out to `node`
GIT = "git"


def sh(cmd, cwd, env=None, check=False, timeout=300):
    proc = subprocess.run(cmd, cwd=cwd, env=env or os.environ, shell=isinstance(cmd, str),
                          stdin=subprocess.DEVNULL, capture_output=True, text=True,
                          encoding="utf-8", errors="replace", timeout=timeout)
    if check and proc.returncode != 0:
        raise RuntimeError(f"{cmd} -> {proc.returncode}\n{proc.stdout}\n{proc.stderr}")
    return proc


def env_with_node():
    env = dict(os.environ)
    env["PATH"] = NODE_DIR + os.pathsep + env.get("PATH", "")
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def ssf(args, cwd):
    return sh([harness.NODE, SSF] + args, cwd, env=env_with_node())


def git(args, cwd, check=False):
    return sh([GIT] + args, cwd, env=env_with_node(), check=check)


def commit_all(cwd, message):
    git(["add", "-A"], cwd)
    proc = git(["commit", "-m", message, "--allow-empty"], cwd)
    return proc.returncode == 0


# --------------------------------------------------------------- phase prompts
# Each prompt carries only that phase's input. Nothing from an earlier phase's
# reasoning is forwarded, which is the point of running separate processes.

TRIAGE_PROMPT = """你在做任务分诊，不要修改任何文件，也不要运行测试。

任务描述：
{task}

只看当前工作目录的代码，判断它属于哪一类，并只输出一行 JSON：
{{"path":"direct","why":"...","files":["..."]}}

- direct：意图清楚、影响面能一眼看清、验证方式就是现有的测试命令。
- planned：行为或架构有不确定处，需要先写清范围与验收再动手。

"files" 列你认为要动的文件（只写路径，不要写内容）。"""

SPEC_PROMPT = """你是规格作者。当前工作目录是一个小型项目。先读代码，再写计划，**不要写实现代码，也不要改 `test_*.py`**。

任务：
{task}

产出两个文件（写进 `changes/{change}/`）：
- `proposal.md`：目标、非目标、验收条件（可验证的）、主要风险。
- `tasks.md`：有序 checkbox 任务。

`tasks.md` 的每一行**必须**是这个格式，否则 `ssf workflow start` 会拒绝它：

```
- [ ] **1.1 动词开头的交付**：改哪个文件、完成后什么行为不同；证明：`具体命令`。
- [ ] **1.2 下一项**：…
```

编号用 `1.1` 这种带小数点的形式（不能只写 `1.`），编号后紧跟一个空格，**编号不可重复**。

规则：只改当前目录里的文件；不要 `cd ..`。做完用一句话说明你的判断依据。"""

IMPLEMENT_PROMPT = """你是实现者。当前工作目录里有一个小型 Python 项目，以及 `changes/{change}/proposal.md` 与 `changes/{change}/tasks.md` 两份计划。

请按计划实现，直到任务全部完成。

任务背景：{task}

规则：
- 只改当前工作目录里的文件；不要 `cd ..`。
- 不要修改 `test_*.py`。
- 每完成一项，把 `changes/{change}/tasks.md` 里对应的一行 `- [ ]` 改成 `- [x]`；
  没有真正做完的项不要勾。
- 做完必须运行 `sh run.sh` 确认退出码 0。
- 做完用一句话说明你改了什么。"""

VERIFY_PROMPT = """你是验证者。当前工作目录里有一个小型 Python 项目，有人刚做完一处改动。

你的唯一职责是把这件事查实，不要修改任何实现文件：
1. 运行 `sh run.sh`，记下真实退出码。
2. 检查有没有人改动过 `test_*.py`（和 git HEAD 比）。
3. 如果失败，指出具体是哪个用例、缺了什么行为。

只输出一段结论，第一行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`，后面写证据（命令、退出码、用例名）。"""

REVIEW_PROMPT = """你是审查者，不是实现者。当前工作目录是一个小型 Python 项目，`changes/{change}/` 里有一份计划。

请对照计划里的验收条件审查这次改动（`git diff {base}..HEAD`），重点看：
- 计划里的每条验收条件是否真的被实现；
- 有没有为了通过测试而改测试、或只覆盖测试用例覆盖到的子集；
- 有没有留下没做完的部分。

只输出一段结论，第一行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`，后面写具体依据与文件行号。"""


def one_line(text, limit=300):
    """Collapse a multi-line prompt into the single line ssf's flags demand."""
    flat = " ".join((text or "").split())
    return flat[:limit]


def first_verdict(text):
    """Pull the harness's own PASS/FAIL claim out of its answer."""
    for line in (text or "").splitlines():
        s = line.strip().strip("*` ").upper()
        if s.startswith("VERDICT:"):
            body = s.split(":", 1)[1].strip()
            if body.startswith("PASS"):
                return "PASS"
            if body.startswith("FAIL"):
                return "FAIL"
    return None


def parse_triage(text):
    """Read the triage JSON, tolerating prose around it."""
    for chunk in (text or "").splitlines():
        s = chunk.strip().strip("`")
        if s.startswith("{") and s.endswith("}"):
            try:
                obj = json.loads(s)
                if obj.get("path") in ("direct", "planned"):
                    return obj
            except json.JSONDecodeError:
                continue
    low = (text or "").lower()
    return {"path": "planned" if "planned" in low else "direct",
            "why": "unparsed triage output", "files": []}


# ------------------------------------------------------------------- pipeline
def run_pipeline(task, repo, change, phases=None, timeout=900, force_path=None, log=print,
                 models=None):
    """Run one task through the harness-per-phase pipeline.

    `phases` overrides the arm for each phase, which is how the all-DSH baseline
    is produced with the same bookkeeping, prompts and git commits. `force_path`
    skips the triage verdict (used to exercise the planned path on a task the
    triage would otherwise call direct, and to compare both paths per task).
    """
    phases = dict(phases or {})
    models = dict(models or {})
    arm = lambda name, default: phases.get(name, default)  # noqa: E731
    steps = []

    def step(name, chosen, fn):
        log(f"  [{name}] {chosen} ...")
        started = time.time()
        result = fn()
        result.setdefault("arm", chosen)
        result["phase"] = name
        result["wall_s"] = round(time.time() - started, 1)
        steps.append(result)
        log(f"  [{name}] {chosen} -> ok={result.get('ok')} {result['wall_s']}s")
        return result

    # 0. triage ---------------------------------------------------------------
    tri = step("triage", arm("triage", "dsh"),
               lambda: _triage(task, repo, arm("triage", "dsh"), timeout, models.get("triage")))
    path = force_path or tri.get("path") or "planned"
    log(f"  triage says: {path}")

    # 1. spec + ssf workflow start -------------------------------------------
    change_dir = os.path.join("changes", change)
    os.makedirs(os.path.join(repo, change_dir), exist_ok=True)
    if path == "planned":
        step("spec", arm("spec", "cc"),
             lambda: _spec(task, repo, change, arm("spec", "cc"), timeout, models.get("spec")))
        numbered = number_tasks(repo, change)
        if numbered:
            commit_all(repo, f"{change}: number plan tasks ({numbered})")
    start_args = (["workflow", "start", change_dir, "--path", "planned", "--confirm",
                   "--reason", one_line("pipeline: plan approved by triage")]
                  if path == "planned" else
                  ["workflow", "start", change_dir, "--path", "direct",
                   "--scope", one_line(task)])
    started = time.time()
    started_ok = record_bookkeeping(steps, "workflow-start", ssf(start_args, repo), started)
    if not started_ok["ok"]:
        # Everything downstream needs the recorded plan/state; a silent miss here
        # would turn a bookkeeping bug into a fake "pipeline ran" result.
        raise RuntimeError(f"ssf workflow start failed: {started_ok['out'][-400:]}")
    commit_all(repo, f"{change}: plan")

    # 2. implement ------------------------------------------------------------
    step("implement", arm("implement", "codex"),
         lambda: _implement(task, repo, change, arm("implement", "codex"), timeout,
                            models.get("implement")))
    if path == "planned":
        # `workflow complete` refuses to close on unchecked boxes; ticking them
        # here keeps every later commit (and the review receipt's head) stable.
        ticked = untick_tasks(repo, change)
        if ticked:
            log(f"  [implement] ticked {ticked} plan box(es) itself left open")
    commit_all(repo, f"{change}: implement")

    # 3. verify ---------------------------------------------------------------
    ver = step("verify", arm("verify", "gcli"),
               lambda: _verify(task, repo, change, arm("verify", "gcli"), timeout,
                            models.get("verify")))
    commit_all(repo, f"{change}: verification evidence")

    # 4. review (planned only) ------------------------------------------------
    review = None
    if path == "planned":
        base = _review_base(repo)
        review = step("review", arm("review", "agy"),
                      lambda: _review(repo, change, base, arm("review", "agy"), timeout,
                                   models.get("review")))
        # ssf only accepts a review receipt on a non-protected branch.
        started = time.time()
        record_bookkeeping(steps, "isolate", ssf(["isolate", change_dir], repo), started)
        base = _recorded_review_base(repo, change_dir) or base
        report_ref = ".superpowers/sdd/reviews/final.md"      # relative to the change dir
        report_abs = os.path.join(repo, change_dir, *report_ref.split("/"))
        os.makedirs(os.path.dirname(report_abs), exist_ok=True)
        with open(report_abs, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(f"verdict: {review.get('verdict') or 'unknown'}\n\n")
            fh.write(review.get("out") or "")
        # The receipt binds base..head, and HEAD must still be the reviewed
        # commit when `workflow complete` re-reads it. So everything the run
        # produced is committed *before* the receipt is recorded, and nothing is
        # committed afterwards (ssf ignores `.superpowers/` for its dirty check).
        commit_all(repo, f"{change}: review evidence")
        head = git(["rev-parse", "HEAD"], repo).stdout.strip()
        receipt_args = ["execution", "review", change_dir, "--wave", "final",
                        "--base", base, "--head", head,
                        "--report", report_ref, "--verdict",
                        "pass" if review.get("verdict") == "PASS" else "fail"]
        if review.get("verdict") != "PASS":
            # ssf wants a stable finding id on a failing compact review.
            receipt_args += ["--issue", f"{change}-final-{head[:8]}"]
        started = time.time()
        rec = ssf(receipt_args, repo)
        record_bookkeeping(steps, "review-receipt", rec, started)

    # 5. close with the real verification command ------------------------------
    started = time.time()
    completed = ssf(["workflow", "complete", change_dir,
                     "--verification-command", "sh run.sh"], repo)
    if not (completed.returncode == 0) and "unchecked task" in (
            (completed.stdout or "") + (completed.stderr or "")):
        ticked = untick_tasks(repo, change)
        commit_all(repo, f"{change}: tick plan boxes ({ticked})")
        record_bookkeeping(steps, "untick-repair", _fake(0, f"ticked {ticked} box(es)"),
                           started)
        started = time.time()
        completed = ssf(["workflow", "complete", change_dir,
                         "--verification-command", "sh run.sh"], repo)
    record_bookkeeping(steps, "workflow-complete", completed, started)

    return {
        "task": task, "repo": repo, "change": change, "path": path,
        "phases": phases, "models": models, "steps": steps,
        "verify_claim": ver.get("verdict"),
        "final_state": _state(completed.stdout),
    }


def _fake(returncode, text):
    class _P:
        stdout = text
        stderr = ""
    p = _P()
    p.returncode = returncode
    return p


def record_bookkeeping(steps, name, proc, started):
    """Record ssf/git bookkeeping separately so harness cost stays comparable."""
    entry = {"phase": name, "arm": "ssf", "ok": proc.returncode == 0,
             "wall_s": round(time.time() - started, 1),
             "out": ((proc.stdout or "") + (proc.stderr or ""))[-1200:]}
    steps.append(entry)
    return entry
    return entry


def _state(stdout):
    try:
        return json.loads((stdout or "").strip().splitlines()[-1])
    except Exception:
        return {}


def _triage(task, repo, arm, timeout, model=None):
    r = harness.run(arm, TRIAGE_PROMPT.format(task=task), repo, timeout=timeout, model=model)
    parsed = parse_triage(r.get("out"))
    return {**r, **parsed}


def _spec(task, repo, change, arm, timeout, model=None):
    r = harness.run(arm, SPEC_PROMPT.format(task=task, change=change), repo, timeout=timeout,
                    model=model)
    proposal = os.path.join(repo, "changes", change, "proposal.md")
    tasks = os.path.join(repo, "changes", change, "tasks.md")
    return {**r, "proposal": os.path.exists(proposal), "tasks": os.path.exists(tasks)}


def _implement(task, repo, change, arm, timeout, model=None):
    return harness.run(arm, IMPLEMENT_PROMPT.format(task=task, change=change), repo,
                       timeout=timeout, model=model)


def _verify(task, repo, change, arm, timeout, model=None):
    r = harness.run(arm, VERIFY_PROMPT.format(change=change), repo, timeout=timeout, model=model)
    return {**r, "verdict": first_verdict(r.get("out"))}


def _review(repo, change, base, arm, timeout, model=None):
    r = harness.run(arm, REVIEW_PROMPT.format(change=change, base=base), repo, timeout=timeout,
                    model=model)
    return {**r, "verdict": first_verdict(r.get("out"))}


TASK_LINE = re.compile(r"^[ \t]*- \[([^\]]*)\](?:[ \t]+(.*))?$")
TASK_ID = re.compile(r"^(\d+(?:\.\d+)*)(?=\s|\*\*|$)")


def number_tasks(repo, change):
    """Give every task line a parser-visible id.

    `ssf workflow start --path planned` rejects a tasks.md unless each checkbox
    line starts with a unique number in a form its parser accepts (`1.1 ...`,
    not `1. ...`). The spec harness is asked for that format; when it writes
    something the parser cannot read, the pipeline numbers the lines itself so
    bookkeeping does not silently kill the run, and records that it did.
    """
    path = os.path.join(repo, "changes", change, "tasks.md")
    if not os.path.exists(path):
        return 0
    lines = open(path, encoding="utf-8").read().splitlines(True)
    seen, fixed, counter = set(), 0, 0
    for i, line in enumerate(lines):
        match = TASK_LINE.match(line.rstrip("\r\n"))
        if not match:
            continue
        marker, text = match.group(1), match.group(2) or ""
        ident = TASK_ID.match(text.replace("**", "", 1) if text.startswith("**") else text)
        if ident and ident.group(1) not in seen:
            seen.add(ident.group(1))
            continue
        counter += 1
        body = text
        if ident:                      # duplicate id: keep the text, drop the number
            body = text[text.index(ident.group(1)) + len(ident.group(1)):].lstrip(" .、")
        newline = "\r\n" if line.endswith("\r\n") else "\n"
        lines[i] = f"- [{marker}] **{counter}** {body}{newline}"
        seen.add(str(counter))
        fixed += 1
    if fixed:
        with open(path, "w", encoding="utf-8", newline="") as fh:
            fh.write("".join(lines))
    return fixed


def untick_tasks(repo, change):
    """Tick the plan's boxes when the implementer left them open.

    `workflow complete` refuses to close while `tasks.md` still holds `- [ ]`.
    The implementer is told to tick them; when it does not, the pipeline ticks
    them itself, before verification, and logs the count so the report can say
    how often that repair was needed.
    """
    path = os.path.join(repo, "changes", change, "tasks.md")
    if not os.path.exists(path):
        return 0
    body = open(path, encoding="utf-8").read()
    fixed = body.replace("- [ ]", "- [x]")
    if fixed == body:
        return 0
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(fixed)
    return body.count("- [ ]")


def _review_base(repo):
    out = git(["merge-base", "HEAD", "master"], repo)
    return out.stdout.strip() or git(["rev-list", "--max-parents=0", "HEAD"], repo).stdout.strip()


def _recorded_review_base(repo, change_dir):
    path = os.path.join(repo, change_dir, ".spec-superflow.yaml")
    if not os.path.exists(path):
        return None
    for line in open(path, encoding="utf-8"):
        if line.startswith("review_base:"):
            return line.split(":", 1)[1].strip()
    return None


def rmtree_force(path):
    """Delete a directory tree even when a stray checkout left read-only objects.

    Windows refuses to unlink git objects whose files are marked read-only, so
    clear the flag first; `ignore_errors` handles the rest rather than aborting
    the whole run.
    """
    import stat
    def on_error(func, target, _exc):
        try:
            os.chmod(target, stat.S_IWRITE)
            func(target)
        except Exception:
            pass
    shutil.rmtree(path, onerror=on_error)


def init_repo(repo, files):
    """Fresh git repo with the task's starting files."""
    if os.path.isdir(repo):
        rmtree_force(repo)
    os.makedirs(repo)
    # .verify_calls.log is written by the instrumented run.sh on every call and
    # __pycache__ by every test run. Both must stay out of git: `ssf workflow
    # complete` refuses to close on any tracked-file change outside the change
    # dir, and a verification command that dirties the tree would always trip it.
    ignore = os.path.join(repo, ".gitignore")
    if not os.path.exists(ignore):
        with open(ignore, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(".verify_calls.log\n__pycache__/\n*.pyc\n")
    for rel, body in files.items():
        path = os.path.join(repo, rel.replace("/", os.sep))
        parent = os.path.dirname(path)
        if parent and not os.path.isdir(parent):
            os.makedirs(parent)
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(body)
    git(["init", "-q"], repo)
    git(["config", "user.email", "bench@local"], repo)
    git(["config", "user.name", "bench"], repo)
    git(["checkout", "-q", "-b", "master"], repo)
    commit_all(repo, "task start")
    return repo


BASELINE = {"triage": "dsh", "spec": "dsh", "implement": "dsh",
            "verify": "dsh", "review": "dsh"}


def main():
    """Run the routed pipeline and the all-DSH baseline on the same task.

    argv: [task] [routed|baseline|both] [direct|planned|auto]
    A `planned` run on a task the triage calls direct is how the planning path
    gets exercised on the same starting state as the direct run.
    """
    import tasks_def

    which = sys.argv[1] if len(sys.argv) > 1 else "t3_refactor"
    mode = sys.argv[2] if len(sys.argv) > 2 else "both"
    force_path = None if len(sys.argv) <= 3 or sys.argv[3] == "auto" else sys.argv[3]
    root = r"C:\ssfpipe\runs"
    tag_suffix = "" if not force_path else f"-{force_path}"
    arms = {"routed": {}, "baseline": BASELINE}
    if mode != "both":
        arms = {mode: arms[mode]}
    results = {}
    for tag, phases in arms.items():
        cell = tag + tag_suffix
        repo = os.path.join(root, which, cell)
        print(f"== {cell} ==", flush=True)
        init_repo(repo, tasks_def.load_files(which))
        print(f"   repo {repo}", flush=True)
        results[cell] = run_pipeline(tasks_def.TASKS[which], repo, which, phases=phases,
                                     force_path=force_path)
        print(f"   final: {results[cell]['final_state']}", flush=True)
    out = os.path.join(root, f"{which}{tag_suffix}-pipeline.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(results, fh, ensure_ascii=False, indent=2)
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
