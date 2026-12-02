"""Uniform invocation layer for the five coding harnesses.

Every arm takes the same inputs (a task prompt, a working directory) and returns
the same shape of telemetry. Everything here was measured in earlier rounds of
this benchmark; the per-arm quirks are documented next to the code that handles
them so the numbers stay comparable.

Arms
----
dsh    DeepSeek Harness headless one-shot bundle (profile `dshbench`)
cc     Claude Code CLI
codex  Codex CLI
gcli   Gemini CLI
agy    Antigravity CLI

Model is fixed to the same routing group for every arm: this benchmark compares
harnesses, not models.
"""
import json
import os
import re
import shutil
import subprocess
import time

HOME = os.path.expanduser("~")
NODE = os.path.join(HOME, "AppData", "Local", "codegraph", "current", "node.exe")
DSH_BIN = r"C:\Projects\deepseek-harness\apps\cli\lib\bin.js"
DSH_PROFILE = "dshbench"
CLAUDE = os.path.join(HOME, ".local", "bin", "claude.exe")
CODEX = os.path.join(HOME, "AppData", "Local", "Programs", "OpenAI", "Codex", "bin", "codex.EXE")
AGY = r"C:\Software\agy\antigravity.exe"
GEMINI_BUNDLE = r"C:\Software\gcli\bundle\gemini.js"
AGY_PROXY = "http://127.0.0.1:3490"
MAGPIE = "http://127.0.0.1:3425"
MODEL_SLASH = "auto/deepseek-v4.1-flash"      # magpie routing group id
MODEL_FLAT = "deepseek-v4.1-flash"            # bare model name for open-design endpoint
CATALOG = r"C:/Software/apshim/maestro-models.json"
GCLI_HOME = os.environ.get("GCLI_HOME", r"C:\Software\ssfpipe\gcli-home")


def _cred(name):
    """Read one key out of the harness credential store."""
    path = os.path.join(HOME, ".dsh", ".credentials.yaml")
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    m = re.search(rf"^\s*{re.escape(name)}:\s*(\S+)\s*$", text, re.M)
    if not m:
        raise RuntimeError(f"credential {name} not found")
    return m.group(1)


def _run(cmd, cwd, env, timeout):
    """Run a harness and always return (proc, wall_seconds, timed_out)."""
    started = time.time()
    try:
        proc = subprocess.run(
            cmd, cwd=cwd, env=env, timeout=timeout,
            stdin=subprocess.DEVNULL, capture_output=True, text=True,
            encoding="utf-8", errors="replace",
        )
        timed_out = False
    except subprocess.TimeoutExpired as exc:
        return exc, time.time() - started, True
    return proc, time.time() - started, False


def _row(arm, proc, wall, timed_out, out="", extra=None):
    if timed_out:
        text = getattr(proc, "stdout", "") or ""
        return {"arm": arm, "ok": False, "timed_out": True, "wall_s": round(wall, 1),
                "out": text[-2000:], "err": "timeout", **(extra or {})}
    return {
        "arm": arm, "ok": proc.returncode == 0, "timed_out": False,
        "wall_s": round(wall, 1), "out": out or (proc.stdout or ""),
        "err": (proc.stderr or "")[-4000:], **(extra or {}),
    }


# --------------------------------------------------------------------------- dsh
def run_dsh(prompt, cwd, timeout=600, model=None):
    """dsh headless: one task per invocation.

    `model` is accepted for signature parity but has no effect: the dsh
    launcher has no `--model` flag (`node apps/cli/lib/bin.js --profile <p>
    headless ...`); the route is fixed by the profile's agent-default-model.

    `--json` is used instead of the plain text answer because it carries the
    per-step telemetry: every `step_end` has a `usage` object and every tool
    invocation is a `tool_call` line. Reading the session log (zstd, multi-frame)
    is no longer needed for a single run. stdout is answer text under `final`.
    """
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    cmd = [NODE, DSH_BIN, "--profile", DSH_PROFILE, "headless", "--json", prompt]
    proc, wall, timed_out = _run(cmd, cwd, env, timeout)
    tools, calls = [], 0
    tokens = {"input": 0, "output": 0, "cache_read": 0}
    text = ""
    for line in ((getattr(proc, "stdout", "") or "")).splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        kind = ev.get("type")
        if kind == "tool_call":
            tools.append(ev.get("tool"))
        elif kind == "status" and ev.get("phase") == "step_end":
            calls += 1
            usage = ev.get("usage") or {}
            tokens["input"] += usage.get("inputTokens") or 0
            tokens["output"] += usage.get("outputTokens") or 0
            tokens["cache_read"] += usage.get("cacheReadTokens") or 0
        elif kind == "final":
            text = ev.get("text") or ""
    return _row("dsh", proc, wall, timed_out, out=text,
                extra={"tools": tools, "requests": calls, "tokens": tokens})


def dsh_session_paths(cwd):
    """Session logs for a workspace, newest first (dsh names them by workspace)."""
    key = cwd.replace(":", "-").replace("\\", "-")
    base = os.path.join(HOME, ".dsh", "sessions", "--" + key + "--")
    if not os.path.isdir(base):
        return []
    names = sorted(os.listdir(base), key=lambda n: os.path.getmtime(os.path.join(base, n)),
                   reverse=True)
    return [os.path.join(base, n, "session.v4.jsonl.zstd") for n in names]


# ---------------------------------------------------------------------------- cc
def run_cc(prompt, cwd, timeout=600, model=None):
    """Claude Code CLI, pointed at the magpie gateway.

    `--permission-mode bypassPermissions` is what lets it edit without a prompt.
    The CLI prints a `[claude-code:unrecognized_model]` notice on stderr for any
    non-Anthropic id; it is harmless and shows up in every run.
    """
    env = dict(os.environ,
               ANTHROPIC_BASE_URL=MAGPIE,
               ANTHROPIC_AUTH_TOKEN="magpie",
               PYTHONIOENCODING="utf-8")
    cmd = [CLAUDE, "-p", "--permission-mode", "bypassPermissions",
           "--model", model or MODEL_SLASH, "--output-format", "stream-json", "--verbose", prompt]
    proc, wall, timed_out = _run(cmd, cwd, env, timeout)
    text, tools, tokens, turns = "", [], {}, 0
    for line in ((getattr(proc, "stdout", "") or "")).splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        kind = ev.get("type")
        if kind == "assistant":
            for part in (ev.get("message") or {}).get("content") or []:
                if part.get("type") == "tool_use":
                    tools.append(part.get("name"))
        elif kind == "result":
            text = ev.get("result") or ""
            usage = ev.get("usage") or {}
            tokens = {
                "input": (usage.get("input_tokens") or 0)
                         + (usage.get("cache_creation_input_tokens") or 0),
                "output": usage.get("output_tokens") or 0,
                "cache_read": usage.get("cache_read_input_tokens") or 0,
            }
            turns = ev.get("num_turns") or 0
    return _row("cc", proc, wall, timed_out, out=text,
                extra={"tools": tools, "requests": turns, "tokens": tokens})


# ------------------------------------------------------------------------- codex
def run_codex(prompt, cwd, timeout=600, model=None):
    """Codex CLI against the magpie gateway.

    `model` overrides the route for this call only (default MODEL_SLASH).

    Three configuration facts, each measured the hard way:
    * `--sandbox danger-full-access`: `workspace-write` plus maestro's
      `windows.sandbox="elevated"` hangs forever on this Windows build.
    * `model_catalog_json` must use forward slashes; with a backslash path codex
      ignores the catalog and falls back to shell-mediated edits.
    * `--ignore-user-config` keeps `~/.codex/config.toml`'s model out of the run.

    The base URL is the magpie gateway rather than the provider's own endpoint:
    the provider key in the DSH credential store hit `402 insufficient_balance`
    while the same model served fine through magpie, and every other arm already
    goes through magpie, so this keeps one route for all five harnesses.
    """
    env = dict(os.environ, MAGPIE_GATEWAY_KEY=_cred("MAGPIE_GATEWAY_KEY") or "magpie",
               PYTHONIOENCODING="utf-8")
    cmd = [CODEX, "exec", "--ignore-user-config",
           "-c", f'model="{model or MODEL_SLASH}"',
           "-c", 'model_provider="magpie"',
           "-c", 'model_providers.magpie.name="magpie"',
           "-c", f'model_providers.magpie.base_url="{MAGPIE}/v1"',
           "-c", 'model_providers.magpie.env_key="MAGPIE_GATEWAY_KEY"',
           "-c", 'model_providers.magpie.wire_api="responses"',
           "-c", f'model_catalog_json="{CATALOG}"',
           "--sandbox", "danger-full-access", "--skip-git-repo-check", prompt]
    proc, wall, timed_out = _run(cmd, cwd, env, timeout)
    # `codex exec` prints the answer on stdout and reports its own token total on
    # the last lines of stderr ("tokens used\n9,376").
    tokens, tools = {}, []
    match = re.search(r"tokens used\s*\n\s*([\d,]+)", (proc.stderr or ""))
    if match:
        tokens["total"] = int(match.group(1).replace(",", ""))
    for line in (proc.stdout or "").splitlines():
        stripped = line.strip()
        if stripped.startswith(("apply_patch", "shell", "run", "read")):
            tools.append(stripped.split()[0])
    return _row("codex", proc, wall, timed_out, extra={"tokens": tokens, "tools": tools})


# -------------------------------------------------------------------------- gcli
def ensure_gcli_home():
    """Gemini CLI needs an auth selection on disk before it will run."""
    settings = os.path.join(GCLI_HOME, ".gemini", "settings.json")
    os.makedirs(os.path.dirname(settings), exist_ok=True)
    if not os.path.exists(settings):
        with open(settings, "w", encoding="utf-8") as fh:
            json.dump({"security": {"auth": {"selectedType": "gemini-api-key"}}}, fh)


def run_gcli(prompt, cwd, timeout=600, model=None):
    """Gemini CLI against the magpie gateway.

    Four requirements, each of which fails loudly on its own: GEMINI_CLI_HOME
    with an auth selection, `--skip-trust`, the gateway base URL, and stdin on
    DEVNULL (inheriting a pipe makes it die with `EBADF: bad file descriptor`).
    `--approval-mode yolo` is required or the write tools stay unauthorised.
    """
    ensure_gcli_home()
    env = dict(os.environ,
               GEMINI_CLI_HOME=GCLI_HOME,
               GEMINI_CLI_TRUST_WORKSPACE="true",
               GOOGLE_GEMINI_BASE_URL=MAGPIE,
               GEMINI_API_KEY="magpie",
               PYTHONIOENCODING="utf-8")
    cmd = [NODE, GEMINI_BUNDLE, "-p", prompt, "-m", model or MODEL_SLASH,
           "--approval-mode", "yolo", "--skip-trust", "--output-format", "json"]
    proc, wall, timed_out = _run(cmd, cwd, env, timeout)
    text, tokens, calls = proc.stdout or "", {}, 0
    try:
        payload = json.loads(proc.stdout)
        text = payload.get("response") or ""
        stats = payload.get("stats") or {}
        for model_stats in (stats.get("models") or {}).values():
            t = model_stats.get("tokens") or {}
            tokens["input"] = tokens.get("input", 0) + (t.get("prompt") or 0)
            tokens["output"] = tokens.get("output", 0) + (t.get("candidates") or 0)
            tokens["cache_read"] = tokens.get("cache_read", 0) + (t.get("cached") or 0)
        calls = ((stats.get("tools") or {}).get("totalCalls")) or 0
    except Exception:
        pass
    return _row("gcli", proc, wall, timed_out, out=text,
                extra={"requests": calls, "tokens": tokens})


# --------------------------------------------------------------------------- agy
def agy_proxy_up():
    import socket
    with socket.socket() as sock:
        sock.settimeout(1.0)
        return sock.connect_ex(("127.0.0.1", 3490)) == 0


def start_agy_proxy():
    """Bring the model-renaming proxy up if it is not already listening.

    antigravity only accepts its own catalog of model ids, so a local proxy
    rewrites whatever id it sends onto the magpie routing group. Upstream must
    answer with SSE; a plain JSON body makes agy fail on `invalid stream chunk`.
    """
    if agy_proxy_up():
        return None
    proc = subprocess.Popen([os.path.join(HOME, "AppData", "Local", "Programs", "Python",
                                          "Python311", "python.exe"), "-X", "utf8",
                             r"C:\Software\agy\gemini_proxy.py"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=getattr(subprocess, "DETACHED_PROCESS", 0))
    for _ in range(40):
        if agy_proxy_up():
            return proc
        time.sleep(0.25)
    return proc


def run_agy(prompt, cwd, timeout=600, model=None):
    """Antigravity CLI, `--output-format stream-json` for tool-level telemetry.

    Tool steps arrive as ACTIVE/DONE pairs; counting only DONE gives the real
    call count.
    """
    start_agy_proxy()
    env = dict(os.environ,
               GEMINI_API_KEY="magpie",
               GOOGLE_GEMINI_BASE_URL=AGY_PROXY,
               PYTHONIOENCODING="utf-8")
    cmd = [AGY, "-p", prompt, "--output-format", "stream-json",
           "--dangerously-skip-permissions"]
    proc, wall, timed_out = _run(cmd, cwd, env, timeout)
    tools, requests, text = [], 0, ""
    for line in (proc.stdout or "").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        name = ev.get("event")
        if name == "step_update":
            step = ev.get("step_update") or {}
            if step.get("state") == "DONE" and step.get("step_type") == "tool":
                tools.append(step.get("tool_name") or (step.get("tool_info") or {}).get("name"))
            if step.get("state") == "DONE" and step.get("step_type") == "agent_response":
                requests += 1
        elif name == "result":
            text = (ev.get("result") or {}).get("response") or ""
    return _row("agy", proc, wall, timed_out, out=text,
                extra={"tools": tools, "requests": requests})


RUNNERS = {"dsh": run_dsh, "cc": run_cc, "codex": run_codex,
           "gcli": run_gcli, "agy": run_agy}


def run(arm, prompt, cwd, timeout=600, model=None):
    return RUNNERS[arm](prompt, cwd, timeout=timeout, model=model)
