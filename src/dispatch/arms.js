// The other harnesses a plan may hand a role to, and the one way to start them.
//
// An "arm" is a coding CLI that can do one stage's work: `codex`, `cc` (Claude
// Code), `agy` (Antigravity) or `grok`. Gemini CLI (`gcli`) is not one of them:
// Antigravity replaced it, and the bench that measured `gcli` for `verify` was
// run before that; the number survives in the table's `why`, the harness does
// not survive in this file. Each is started as
// a plain process with one argv and one parser; nothing in between. That is a
// deliberate demotion of T3 Code, which used to sit in this path and earned it
// out: a settings file whose schema we wrote wrong (T3 answered "Could not read
// settings"), a project registry that refuses a thread in a directory it has
// never seen (our attempts run in `.../worktrees/<campaign>/<attempt>`), and a
// `cmd /d /s /c` quoting bug that turned a quoted path into a literal. A spawn
// has none of those failure modes and needs nothing installed but the CLI and
// the gateway.
//
// Every arm also talks to magpie (`http://127.0.0.1:3425`), not to its vendor:
// the model slug is a magpie routing group, so the money is magpie's and one
// key serves all of them. No drive letters in this file -- the only absolute
// path it may know is the one an operator sets in the environment.
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** The routing group every arm starts on when a role did not choose one. */
export const DEFAULT_ARM_MODEL = 'auto/deepseek-v4.1-flash'

/**
 * Where each CLI lives and how it is spelled.
 *
 * `candidates` are home-relative install locations, probed in order; the env var
 * always wins. `dsh` is absent on purpose: the loop runs that one itself, and
 * listing it here would invite a plan to spawn the process it is already in.
 */
export const CLI_ARMS = {
  cc: { kind: 'cc', env: 'LOOM_CLAUDE_CLI', why: 'Claude Code, run directly', candidates: ['.local/bin/claude.exe'] },
  codex: {
    kind: 'codex',
    env: 'LOOM_CODEX_CLI',
    why: 'Codex CLI, run directly',
    candidates: ['AppData/Local/Programs/OpenAI/Codex/bin/codex.EXE'],
  },
  agy: { kind: 'agy', env: 'LOOM_AGY_CLI', why: 'Antigravity, run directly', candidates: [] },
  grok: { kind: 'grok', env: 'LOOM_GROK_CLI', why: 'Grok CLI, run directly', candidates: ['.local/bin/grok.exe'] },
}

/** The harnesses a plan may name, in the order a settings page lists them. */
export const ARM_NAMES = ['dsh', 'cc', 'codex', 'agy', 'grok']

const MAGPIE = 'http://127.0.0.1:3425'

/** Where the Gemini CLI bundle, the node that runs it, and the gateway live. */
export function cliPaths({ env = process.env, home = homedir() } = {}) {
  const bundle = typeof env?.LOOM_GCLI_BUNDLE === 'string' ? env.LOOM_GCLI_BUNDLE.trim() : ''
  const node = typeof env?.LOOM_NODE === 'string' && env.LOOM_NODE.trim() ? env.LOOM_NODE.trim() : process.execPath
  const cliHome =
    typeof env?.LOOM_GCLI_HOME === 'string' && env.LOOM_GCLI_HOME.trim()
      ? env.LOOM_GCLI_HOME.trim()
      : join(home, '.dsh', 'gemini-home')
  const baseUrl =
    typeof env?.LOOM_MAGPIE_URL === 'string' && env.LOOM_MAGPIE_URL.trim() ? env.LOOM_MAGPIE_URL.trim() : MAGPIE
  return { bundle: bundle || null, node, cliHome, baseUrl }
}

/** Resolve one arm's executable: the env override first, then home-relative probes. */
export function cliBinary(arm, { env = process.env, home = homedir(), exists = existsSync } = {}) {
  const spec = CLI_ARMS[arm] ?? null
  if (!spec) return { spec: null, binary: null, source: null }
  const named = typeof env?.[spec.env] === 'string' ? env[spec.env].trim() : ''
  if (named) return { spec, binary: named, source: spec.env }
  for (const rel of spec.candidates ?? []) {
    const candidate = join(home, rel)
    if (exists(candidate)) return { spec, binary: candidate, source: `home:${rel}` }
  }
  return { spec, binary: null, source: null }
}

/**
 * Can this arm run, and where is its binary?
 *
 * `dsh` is answered here too, with `routable: false`, so a caller never has to
 * special-case the loop's own harness before asking.
 */
export function cliRoute(arm, { env = process.env, home = homedir(), exists = existsSync } = {}) {
  if (!arm || arm === 'dsh') {
    return { routable: false, transport: 'own', reason: 'the loop runs this one itself', models: [], paths: cliPaths({ env, home }) }
  }
  const found = cliBinary(arm, { env, home, exists })
  if (!found.spec) {
    return {
      routable: false,
      transport: 'cli',
      reason: `${arm} is not a harness this loop knows (${ARM_NAMES.join(', ')})`,
      models: [],
      paths: cliPaths({ env, home }),
    }
  }
  const paths = cliPaths({ env, home })
  if (!found.binary) {
    const where = (found.spec.candidates ?? []).length ? ` at ${found.spec.candidates.join(' or ')}` : ''
    return {
      routable: false,
      transport: 'cli',
      reason: `no ${arm} CLI on this machine: set ${found.spec.env}${where ? ` (default${where})` : ''}`,
      models: [],
      paths,
    }
  }
  if (!exists(found.binary)) {
    return {
      routable: false,
      transport: 'cli',
      reason: `${found.spec.env} points at ${found.binary}, which is not there`,
      models: [],
      paths,
    }
  }
  return {
    routable: true,
    transport: 'cli',
    reason: `${found.spec.why} against magpie`,
    provider: null,
    models: [],
    paths: { ...paths, binary: found.binary },
    kind: found.spec.kind,
  }
}

/** Every arm that can be started on this machine, with the reason when it cannot. */
export function armInventory({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  return ARM_NAMES.map((arm) => {
    const route = cliRoute(arm, { env, home, exists })
    return { arm, routable: route.routable, transport: route.transport, reason: route.reason, binary: route.paths?.binary ?? null }
  })
}

/** The gateway key: the environment, then the dsh credentials file, then the
 * literal the gateway accepts for keyless local use. */
export function magpieKey({ home = homedir(), env = process.env, read = readFileSync, exists = existsSync } = {}) {
  if (typeof env?.MAGPIE_GATEWAY_KEY === 'string' && env.MAGPIE_GATEWAY_KEY.trim()) return env.MAGPIE_GATEWAY_KEY.trim()
  try {
    const file = join(home, '.dsh', '.credentials.yaml')
    if (!exists(file)) return 'magpie'
    const hit = /MAGPIE_GATEWAY_KEY\s*:\s*['"]?([^'"\s]+)/.exec(String(read(file, 'utf8')))
    return hit ? hit[1] : 'magpie'
  } catch {
    return 'magpie'
  }
}

/** The first string any of these keys holds, or null. */
function firstText(value, keys) {
  if (!value || typeof value !== 'object') return null
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key]
  }
  return null
}

/** Parse a whole-JSON reply: Claude Code prints one object, Gemini CLI one too. */
function wholeJson(keys) {
  return (stdout) => {
    const payload = JSON.parse(stdout)
    return firstText(payload, keys)
  }
}

/** Parse the last JSON line that carries an answer (Antigravity's stream-json). */
function lastJsonLine(keys) {
  return (stdout) => {
    const lines = String(stdout || '').split(/\r?\n/).filter((line) => line.trim().startsWith('{'))
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const found = firstText(JSON.parse(lines[i]), keys)
        if (found) return found
      } catch {
        /* a partial line is not an answer */
      }
    }
    return null
  }
}

/** Codex prints the answer as text; an empty transcript is not one. */
function plainText(stdout) {
  const text = String(stdout || '').trim()
  return text || null
}

/**
 * One argv, one environment, one parser -- per arm kind.
 *
 * Every arm is pointed at magpie, so `model` is a routing-group slug and the key
 * is the gateway's. The flags are the ones that were actually observed working
 * for that CLI: codex needs its provider **named** as well as selected (without
 * `model_providers.magpie.name` it exits with "provider name must not be empty"),
 * and Gemini CLI needs `--approval-mode yolo` or its write tools stay
 * unauthorised.
 */
export function armInvocation({ kind, paths, model, prompt, key = 'magpie', effort = null }) {
  const text = String(prompt ?? '')
  const chosen = model || DEFAULT_ARM_MODEL
  // Levels are not portable: cc takes `low|medium|high|xhigh|max`, codex takes
  // `minimal|low|medium|high|xhigh`. `max` is cc's word for the top, so codex gets
  // `xhigh`; anything unrecognised is dropped rather than passed on, because a
  // harness that rejects an unknown level loses the whole run.
  const level = typeof effort === 'string' ? effort.trim().toLowerCase() : ''
  const ccEffort = ['low', 'medium', 'high', 'xhigh', 'max'].includes(level) ? level : null
  const codexEffort = level === 'max' ? 'xhigh' : ['minimal', 'low', 'medium', 'high', 'xhigh'].includes(level) ? level : null
  if (kind === 'cc') {
    return {
      command: paths.binary,
      // `-p` with no value reads the prompt from stdin. Passing a 32 KB brief as
      // argv fails with `spawn ENAMETOOLONG` on Windows, and a research pack is
      // exactly that size.
      args: ['-p', '--permission-mode', 'bypassPermissions', '--model', chosen, ...(ccEffort ? ['--effort', ccEffort] : []), '--output-format', 'json'],
      stdin: true,
      env: { ANTHROPIC_BASE_URL: paths.baseUrl, ANTHROPIC_AUTH_TOKEN: key },
      parse: wholeJson(['result', 'response', 'text']),
    }
  }
  if (kind === 'codex') {
    return {
      command: paths.binary,
      args: [
        'exec',
        '--ignore-user-config',
        '-c', `model=${chosen}`,
        '-c', 'model_provider=magpie',
        '-c', 'model_providers.magpie.name=magpie',
        '-c', `model_providers.magpie.base_url=${paths.baseUrl}/v1`,
        '-c', 'model_providers.magpie.env_key=MAGPIE_GATEWAY_KEY',
        '-c', 'model_providers.magpie.wire_api=responses',
        ...(codexEffort ? ['-c', `model_reasoning_effort=${codexEffort}`] : []),
        '--sandbox', 'danger-full-access',
        '--skip-git-repo-check',
        // `-` reads the task from stdin; a long brief in argv hits the same
        // Windows command-line ceiling as cc.
        '-',
      ],
      stdin: true,
      env: { MAGPIE_GATEWAY_KEY: key },
      parse: plainText,
    }
  }
  if (kind === 'agy') {
    return {
      command: paths.binary,
      args: ['-p', text, '--output-format', 'stream-json', '--dangerously-skip-permissions'],
      env: {},
      parse: lastJsonLine(['response', 'message', 'text', 'content']),
    }
  }
  if (kind === 'grok') {
    // Grok CLI is the one arm whose flags are inferred rather than observed:
    // it is listed so a project can opt in, and `why` says so.
    return {
      command: paths.binary,
      args: ['-p', text, '--model', chosen],
      env: { XAI_API_KEY: key },
      parse: plainText,
    }
  }
  return null
}

/**
 * Run one arm as a plain CLI against magpie.
 *
 * stdin is `ignore` because Gemini CLI dies with EBADF on an inherited pipe. A
 * failed run keeps the last lines of stderr in its error: "exited 1 without an
 * answer" alone sent us looking in the wrong place once already.
 */
export async function runViaCli({
  cwd,
  prompt,
  arm,
  model,
  effort = null,
  timeoutMs = 20 * 60_000,
  env = process.env,
  home = homedir(),
  spawn = nodeSpawn,
  exists = existsSync,
} = {}) {
  const route = cliRoute(arm, { env, home, exists })
  if (!route || !route.routable) {
    return { ok: false, reply: null, error: route?.reason ?? `no CLI transport for ${arm}`, wallMs: 0, timedOut: false }
  }
  const key = magpieKey({ home, env })
  const plan = armInvocation({ kind: route.kind, paths: route.paths, model, prompt, key, effort })
  const text = String(prompt ?? '')
  if (!plan) {
    return { ok: false, reply: null, error: `no argv for ${arm}`, wallMs: 0, timedOut: false }
  }
  return new Promise((resolve) => {
    const startedAt = Date.now()
    let settled = false
    // Every answer from this transport says which transport it came from: a
    // reader with both paths in the history must be able to tell them apart
    // without inferring it from which fields happen to be present.
    const done = (value) => {
      if (settled) return
      settled = true
      resolve({ transport: 'cli', ...value })
    }
    let child
    try {
      child = spawn(plan.command, plan.args, {
        cwd,
        windowsHide: true,
        env: { ...process.env, ...plan.env, PYTHONIOENCODING: 'utf-8' },
        // A prompt is written to stdin when the argv form has a length ceiling
        // (cc, codex); the other arms keep `ignore`, because Gemini CLI dies
        // with EBADF when it inherits a pipe it never reads.
        stdio: [plan.stdin === true ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      done({ ok: false, reply: null, error: `could not start ${arm}: ${err?.message ?? err}`, wallMs: 0, timedOut: false })
      return
    }
    if (plan.stdin === true && child.stdin) {
      try {
        child.stdin.on('error', () => {})
        child.stdin.end(text)
      } catch {
        /* the run will report the failure through close */
      }
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
      done({
        ok: false,
        reply: null,
        error: `the ${arm} run did not settle inside ${Math.round(timeoutMs / 1000)}s`,
        wallMs: Date.now() - startedAt,
        timedOut: true,
      })
    }, Math.max(1, timeoutMs))
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      done({ ok: false, reply: null, error: `could not start ${arm}: ${err?.message ?? err}`, wallMs: Date.now() - startedAt, timedOut: false })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const wallMs = Date.now() - startedAt
      let answer = null
      try {
        answer = plan.parse(stdout)
      } catch (err) {
        answer = null
      }
      if (!answer) {
        const tail = (stderr || stdout).trim().split(/\r?\n/).slice(-2).join(' | ')
        done({
          ok: false,
          reply: null,
          error: `${arm} exited ${code} without an answer${tail ? `: ${tail}` : ''}`,
          wallMs,
          timedOut: false,
          exitCode: typeof code === 'number' ? code : null,
        })
        return
      }
      done({ ok: true, reply: answer, error: null, wallMs, timedOut: false, exitCode: typeof code === 'number' ? code : null })
    })
  })
}
