#!/usr/bin/env python
"""sfpipe — spec-superflow + magpie + per-stage harness routing, one entry point.

What this file is: the front door the rest of the stack is missing. It takes a
task in plain language, decides how hard it is, picks a *path* (`direct` or
`planned`) for spec-superflow, picks a *harness per stage*, and then hands the
whole thing to `pipeline.run_pipeline`, which does the actual work and books it
through spec-superflow's evidence gates.

Three layers, kept deliberately separate:

    magpie        transport only  — one gateway for every provider/model
    sfpipe        policy          — difficulty -> path -> (stage, harness, model)
    spec-superflow bookkeeping    — what was approved, what ran, what proved it

Why the difficulty judgement lives here and not in magpie: magpie's
`smart-split` group used to carry a classifier + `rule` that sent hard tasks to
`commandcode/gpt-6.2-sol`. That member cannot be served on the GOAT plan
(403 MODEL_NOT_IN_PLAN) and the rule is gone from `~/.config/magpie/providers.json`
(only a plain member list remains). Re-inventing an undocumented rule schema
would be guesswork; the judgement is two lines of code here, versioned in git,
and visible in the run record.

Stage -> harness, from the measured 8-task x 5-harness table
(`telemetry_iso.json`, report.md §4-5):

    stage      harness  why (measured, not taste)
    triage     dsh      fewest tool calls of any arm (56/8 tasks); triage is one
                        call and needs no tools at all
    spec       cc       reads most before writing (49 reads vs 23-36); the spec
                        stage is read-heavy by construction
    implement  codex    fewest edit attempts (12 vs 13-24) because a model
                        catalog gives it one atomic apply_patch instead of
                        shell-mediated rewriting
    verify     gcli     cheapest single-command execution (build-type 16.9s)
    review     agy      fastest overall (170s vs 208-259s) and it never saw the
                        implementer's reasoning

Measured effect of this routing against an all-DSH baseline, same model
(`auto/deepseek-v4.1-flash`), same tasks, both arms passing the hidden suites:

    t3_refactor / direct    98.6s vs 137.8s   (-28% wall, -41% tokens)
    t8_debug   / planned   243.1s vs 364.8s   (-33% wall, -41% tokens)

The gain is concentrated in spec (-53%) and review (-43%). `verify` is the
counter-example: gcli 42.3s vs dsh 37.8s (+12%), i.e. DSH is fine at running one
command — do not copy this table without reading that line.

Usage
-----
    python sfpipe.py run "fix the discount rounding in pricing.py" \
        --repo C:\\work\\proj --change fix-rounding

    python sfpipe.py run --task t2_feature --repo C:\\ssfpipe\\runs\\t2 --change t2
    python sfpipe.py triage "how hard is this?"
    python sfpipe.py routes

`--task <name>` is the benchmark mode: it seeds the repo from
`base/<task>` and uses that task's prompt, which is how the numbers above were
produced. Without `--task` the repo is used as-is (real work).

Exit codes: 0 the pipeline completed and spec-superflow verified it, 1 anything
else (the run record still lands on disk so a failure is inspectable).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.request

import harness
import pipeline
import tasks_def

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_ROOT = os.environ.get("SFPIPE_OUT", r"C:\ssfpipe\runs")

# Difficulty -> stage -> harness. Keep this table and the docstring in sync:
# every cell here is justified by a row of the measured telemetry table.
ROUTES = {
    "easy": {"triage": "dsh", "implement": "agy", "verify": "gcli"},
    "medium": {"triage": "dsh", "implement": "codex", "verify": "gcli"},
    "hard": {"triage": "dsh", "spec": "cc", "implement": "codex",
             "verify": "gcli", "review": "agy"},
}

# What the account can actually serve today. `enabled` is the honest bit: only
# DeepSeek V4.1 Flash is available on every arm, so model routing is a no-op
# unless a caller opts in with --models. Flip `enabled` and `route` together
# once a plan that includes Claude Sonnet/Opus 5.5 or GPT-6.2 Sol is paid for.
MODEL_ROUTES = {
    "easy":   {"stage_model": None, "enabled": False,
               "note": "V4.1 Flash is already the cheapest sensible route"},
    "hard":   {"stage_model": None, "enabled": False,
               "note": "GPT-6.2 Sol (II 57.3) and Opus 5.5 (II 59.1) are 403 on "
                       "this plan; GPT-6 Luna (II 27.9) is available but scores "
                       "below V4.1 Flash (II 32.4), so routing 'hard' to it "
                       "would make results worse. Nothing to route to yet."},
}

TRIAGE_PROMPT = """You are triaging a software task. Answer with ONE line of JSON and nothing else.

Task:
{task}

Decide:
- "difficulty": "easy" (one obvious local edit), "medium" (a few files, the
  intended change is clear), or "hard" (needs a written plan first: unclear
  scope, several files, a contract that must not break, or genuine debugging).
- "path": "direct" if the change is bounded and its verification is a single
  command, "planned" if a human would want a proposal before code.

Use exactly this shape:
{{"difficulty": "easy|medium|hard", "path": "direct|planned", "reason": "<12 words>"}}"""

HARD_WORDS = ("重构", "迁移", "多个模块", "跨文件", "设计", "架构", "契约", "不确定",
              "refactor", "migrate", "redesign", "architecture", "contract")
EASY_WORDS = ("改一个", "改一下", "拼写", "typo", "颜色", "文案", "rename", "一行")


def _post_json(url, payload, headers, timeout=60):
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers}, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def triage_model(task, timeout=60):
    """Ask the cheap model for a judgement. Returns None if it is unreachable."""
    try:
        body = _post_json(
            f"{harness.MAGPIE}/v1/chat/completions",
            {"model": harness.MODEL_SLASH, "temperature": 0,
             "messages": [{"role": "user", "content": TRIAGE_PROMPT.format(task=task)}]},
            {"Authorization": "Bearer magpie"})
        text = body["choices"][0]["message"]["content"] or ""
    except Exception as exc:                                   # noqa: BLE001
        print(f"  [triage] model unavailable ({exc.__class__.__name__}), using keywords")
        return None
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        print("  [triage] model answer had no JSON object, using keywords")
        return None
    try:
        got = json.loads(text[start:end + 1])
    except json.JSONDecodeError:
        return None
    if got.get("difficulty") not in ROUTES:
        return None
    if got.get("path") not in ("direct", "planned"):
        got["path"] = "planned" if got["difficulty"] == "hard" else "direct"
    return got


def triage_keywords(task):
    """Deterministic fallback so the pipeline never depends on a live model."""
    low = task.lower()
    hard = sum(word in low for word in HARD_WORDS)
    easy = sum(word in low for word in EASY_WORDS)
    if hard and not easy:
        return {"difficulty": "hard", "path": "planned", "reason": "keyword: hard"}
    if easy and not hard:
        return {"difficulty": "easy", "path": "direct", "reason": "keyword: easy"}
    if len(task) > 600:
        return {"difficulty": "hard", "path": "planned", "reason": "long brief"}
    return {"difficulty": "medium", "path": "direct", "reason": "keyword: medium"}


def triage(task, use_model=True):
    got = triage_model(task) if use_model else None
    if not got:
        got = triage_keywords(task)
        got["source"] = "keywords"
    else:
        got["source"] = "model"
    got.setdefault("difficulty", "medium")
    return got


def run(task, repo, change, path="auto", use_model=True, models_opt=False,
        timeout=900, log=print):
    judged = triage(task, use_model=use_model)
    difficulty = judged["difficulty"]
    chosen_path = judged["path"] if path == "auto" else path
    phases = dict(ROUTES[difficulty])
    models = {}
    if models_opt and MODEL_ROUTES.get(difficulty, {}).get("enabled"):
        models["implement"] = MODEL_ROUTES[difficulty]["stage_model"]

    log(f"sfpipe: difficulty={difficulty} path={chosen_path} "
        f"({judged['source']}: {judged.get('reason', '')})")
    log(f"sfpipe: harnesses {phases}")

    started = time.time()
    result = pipeline.run_pipeline(task, repo, change, phases=phases,
                                   timeout=timeout, force_path=chosen_path, log=log)
    record = {
        "sfpipe_version": 1,
        "task": task[:4000],
        "repo": repo,
        "change": change,
        "triage": judged,
        "path": chosen_path,
        "phases": phases,
        "models": models,
        "wall_s": round(time.time() - started, 1),
        "result": result,
    }
    os.makedirs(OUT_ROOT, exist_ok=True)
    out = os.path.join(OUT_ROOT, f"{change}-sfpipe.json")
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(record, fh, ensure_ascii=False, indent=1)
    log(f"sfpipe: record -> {out}")
    return record


def _prepare_repo(task_name, repo):
    """Benchmark mode: seed the repo the same way pipeline.main does."""
    pipeline.rmtree_force(repo)
    os.makedirs(repo, exist_ok=True)
    pipeline.init_repo(repo, tasks_def.load_files(task_name))


def _verified(result):
    """spec-superflow is the arbiter: read its final state, not our own optimism."""
    state = (result or {}).get("final_state") or {}
    if isinstance(state, dict):
        if "ok" in state:
            return bool(state.get("ok"))
        if state.get("outcome"):
            return state.get("outcome") == "verified"
    for step in (result or {}).get("steps", []):
        if step.get("phase") == "workflow-complete":
            try:
                return bool(json.loads(step.get("out") or "{}").get("ok"))
            except json.JSONDecodeError:
                return False
    return False


def main(argv=None):
    ap = argparse.ArgumentParser(description="spec-superflow + magpie + harness routing")
    sub = ap.add_subparsers(dest="cmd", required=True)

    runp = sub.add_parser("run", help="triage, route, and run the pipeline")
    runp.add_argument("task", nargs="?", default=None, help="task text (omit with --task)")
    runp.add_argument("--task", dest="task_name", default=None,
                      help="benchmark task name from base/<name>")
    runp.add_argument("--repo", required=True)
    runp.add_argument("--change", required=True)
    runp.add_argument("--path", default="auto", choices=["auto", "direct", "planned"])
    runp.add_argument("--no-model-triage", action="store_true")
    runp.add_argument("--models", action="store_true", help="apply MODEL_ROUTES when enabled")
    runp.add_argument("--timeout", type=int, default=900)

    trip = sub.add_parser("triage", help="only judge difficulty")
    trip.add_argument("task")
    trip.add_argument("--no-model", action="store_true")

    sub.add_parser("routes", help="print the routing tables")

    args = ap.parse_args(argv)
    if args.cmd == "routes":
        print(json.dumps({"routes": ROUTES, "model_routes": MODEL_ROUTES,
                          "harness": "dsh/cc/codex/gcli/agy",
                          "model": harness.MODEL_SLASH}, ensure_ascii=False, indent=1))
        return 0
    if args.cmd == "triage":
        print(json.dumps(triage(args.task, use_model=not args.no_model),
                         ensure_ascii=False, indent=1))
        return 0

    task = args.task
    if args.task_name:
        if args.task_name not in tasks_def.TASKS:
            print(f"unknown task {args.task_name}; known: {sorted(tasks_def.TASKS)}")
            return 2
        task = tasks_def.TASKS[args.task_name]
        _prepare_repo(args.task_name, args.repo)
    if not task:
        print("need a task text or --task <name>")
        return 2

    try:
        rec = run(task, args.repo, args.change, path=args.path,
                  use_model=not args.no_model_triage, models_opt=args.models,
                  timeout=args.timeout)
    except Exception as exc:                                   # noqa: BLE001
        print(f"sfpipe: pipeline failed: {exc}")
        return 1
    ok = _verified(rec["result"])
    print(f"sfpipe: {'OK' if ok else 'FAILED'} in {rec['wall_s']}s")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
