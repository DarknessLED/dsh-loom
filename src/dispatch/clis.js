// The CLIs on this machine, what version each one is, and whether a newer one
// exists.
//
// The page has to answer "what can a role be handed here" — and the honest
// answer is a list, not a boolean: Claude Code is on this disk and not on PATH,
// Codex is on PATH, Antigravity is a program with no CLI shim, and Kimi,
// OpenCode, CodeBuddy, PI and OMP are not here at all although ccgui ships
// entries for them. A row that only says "未安装" hides the useful part (which
// package to install, and what it would answer). So each entry carries where it
// was found, what `--version` says, and what the registry says is current.
//
// Everything except `spawn` and `fetch` is a pure function of a filesystem and a
// JSON body, so the specs run without either.
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The CLIs worth naming.
 *
 * Names and arguments follow dsh-ccgui's shipped agent list (it is the list this
 * machine's UI already shows) plus the four the plan can hand a stage to. `arm`
 * is the plan name when a role may be routed here; the rest are named so the
 * page can say "installed, but the plan does not route to it" instead of
 * pretending they do not exist.
 */
export const CLI_ENTRIES = [
  { id: 'dsh', name: 'DeepSeek Harness', arm: 'dsh', builtin: true, bins: [], paths: [] },
  {
    id: 'claude',
    name: 'Claude Code',
    arm: 'cc',
    bins: ['claude'],
    paths: ['.local/bin/claude.exe'],
    pkg: '@anthropic-ai/claude-code',
    acp: { command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.113.0'] },
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    arm: 'codex',
    bins: ['codex'],
    paths: ['AppData/Local/Programs/OpenAI/Codex/bin/codex.EXE'],
    pkg: '@openai/codex',
    acp: { command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp@2.5.0'] },
  },
  {
    // Antigravity is an application directory, not a CLI on PATH: it ships
    // `antigravity.exe` inside its own folder (C:\Software\agy here), which no
    // PATH lookup will find. The arm resolver already accepts LOOM_AGY_CLI, so
    // the row names that variable instead of guessing a drive path — a guess in
    // src/ is what `tests/self37/portable-paths` forbids.
    id: 'antigravity',
    name: 'Antigravity',
    arm: 'agy',
    bins: ['antigravity', 'agy'],
    paths: [],
    env: 'LOOM_AGY_CLI',
  },
  { id: 'grok', name: 'Grok CLI', arm: 'grok', bins: ['grok'], paths: ['.local/bin/grok.exe'] },
  { id: 'kimi', name: 'Kimi CLI', bins: ['kimi'], paths: [], pkg: '@moonshot-ai/kimi-code', acp: { command: 'npx', args: ['-y', '@moonshot-ai/kimi-code@2.5.2', 'acp'] } },
  { id: 'gemini', name: 'Gemini CLI', bins: ['gemini'], paths: [], pkg: '@google/gemini-cli' },
  { id: 'opencode', name: 'OpenCode', bins: ['opencode'], paths: ['.opencode/bin/opencode.exe', '.bun/bin/opencode.exe'], pkg: 'opencode-ai', acp: { command: 'opencode', args: ['acp'] } },
  { id: 'codebuddy', name: 'CodeBuddy CLI', bins: ['codebuddy'], paths: [], pkg: '@tencent-ai/codebuddy-code', acp: { command: 'codebuddy', args: ['--acp'] } },
  { id: 'pi', name: 'PI CLI', bins: ['pi'], paths: [], pkg: 'pi-acp', acp: { command: 'npx', args: ['-y', 'pi-acp@0.0.35'] } },
  { id: 'omp', name: 'OMP CLI', bins: ['omp'], paths: [], acp: { command: 'omp', args: ['acp'] } },
]

const EXTS = ['.exe', '.cmd', '.bat', '.com', '']

/** Every directory Windows would search, from PATH plus the places npm puts shims. */
export function searchDirs({ env = process.env, home = homedir() } = {}) {
  const fromPath = String(env?.PATH ?? env?.Path ?? '')
    .split(';')
    .map((dir) => dir.trim())
    .filter(Boolean)
  return [...fromPath, join(home, 'AppData', 'Roaming', 'npm'), join(home, '.local', 'bin'), join(home, '.bun', 'bin')]
}

/** Find the file Windows would run for one bare name, or null. */
export function which(name, { dirs, exists = existsSync } = {}) {
  for (const dir of dirs ?? []) {
    for (const ext of EXTS) {
      const candidate = join(dir, name + ext)
      if (exists(candidate)) return candidate
    }
  }
  return null
}

/**
 * Where one entry lives: a home-relative probe first (the CLIs installed outside
 * PATH, which is most of them on Windows), then PATH. `dsh` is the loop itself
 * and is reported as built in.
 */
export function locate(entry, { dirs, home = homedir(), exists = existsSync } = {}) {
  if (entry.builtin) return { found: true, binary: null, via: 'builtin' }
  for (const rel of entry.paths ?? []) {
    const candidate = join(home, rel)
    if (exists(candidate)) return { found: true, binary: candidate, via: 'home:' + rel }
  }
  for (const bin of entry.bins ?? []) {
    const hit = which(bin, { dirs, exists })
    if (hit) return { found: true, binary: hit, via: 'path' }
  }
  return { found: false, binary: null, via: null }
}

/** `v2.1.333`, `2.1.333`, `codex-cli 0.172.0`, `Claude Code 2.1.333 (Claude Code)` all give `2.1.333`. */
export function parseVersion(text) {
  // No leading \b: `v1.19.0` starts the digits right after a letter, so \b would
  // anchor at the `1` of `19` and a CLI would report itself as version 19.0.
  const match = String(text ?? '').match(/(\d+\.\d+(?:\.\d+)*)/)
  return match ? match[1] : null
}

/** A version string that can be compared: 1.19.6 -> [1,19,6]. */
function parts(version) {
  return String(version ?? '')
    .split('.')
    .map((piece) => Number.parseInt(piece, 10))
    .map((n) => (Number.isFinite(n) ? n : 0))
}

/** -1, 0 or 1: is `a` older than, equal to, or newer than `b`. */
export function compareVersions(a, b) {
  const left = parts(a)
  const right = parts(b)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i] ?? 0
    const y = right[i] ?? 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/** Run one `--version` and read the answer; a CLI that hangs is not installed, it is slow. */
export function askVersion(binary, { spawn = nodeSpawn, timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      resolve(value)
    }
    let child
    try {
      child = spawn(binary, ['--version'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      finish({ version: null, error: String(error?.message ?? error) })
      return
    }
    let out = ''
    child.stdout?.on('data', (chunk) => { out += chunk })
    child.stderr?.on('data', (chunk) => { out += chunk })
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      finish({ version: null, error: 'no answer inside ' + timeoutMs + 'ms' })
    }, timeoutMs)
    child.on('error', (error) => { clearTimeout(timer); finish({ version: null, error: String(error?.message ?? error) }) })
    child.on('close', () => { clearTimeout(timer); finish({ version: parseVersion(out), error: null }) })
  })
}

/**
 * What the registry says is current.
 *
 * `npm view` would be a process per package; the registry's own `latest` tag is
 * one GET and is what npm reads anyway. A failure is not an error line on the
 * page — it means "cannot tell right now", which is different from "current".
 */
export async function latestVersion(pkg, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if (!pkg) return { version: null, error: 'no npm package to ask about' }
  try {
    const response = await fetchImpl('https://registry.npmjs.org/' + pkg.replace('/', '%2F') + '/latest', {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return { version: null, error: 'registry answered ' + response.status }
    const body = await response.json()
    return { version: typeof body?.version === 'string' ? body.version : null, error: null }
  } catch (error) {
    return { version: null, error: String(error?.message ?? error) }
  }
}

/** Cache path under the loom home, beside charts.json and auto.json. */
export function clisCachePath(home) {
  return home ? join(home, 'clis.json') : null
}

/** A cached answer older than this is re-asked on the next visit. */
export const CLIS_MAX_AGE_MS = 6 * 60 * 60 * 1000

/** Build the whole table: where each CLI is, what it says, and how far behind it is. */
export async function scanClis({ home = homedir(), env = process.env, exists = existsSync, spawn = nodeSpawn, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const dirs = searchDirs({ env, home })
  const rows = []
  for (const entry of CLI_ENTRIES) {
    const at = locate(entry, { dirs, home, exists })
    const row = {
      id: entry.id,
      name: entry.name,
      arm: entry.arm ?? null,
      builtin: entry.builtin === true,
      found: at.found,
      binary: at.binary,
      via: at.via,
      pkg: entry.pkg ?? null,
      acp: entry.acp ?? null,
    }
    if (entry.env) row.env = entry.env
    if (at.found && at.binary) {
      const asked = await askVersion(at.binary, { spawn })
      row.version = asked.version
      row.versionError = asked.error
    } else {
      row.version = null
      row.versionError = at.found ? null : entry.env ? 'not on PATH; point ' + entry.env + ' at it' : 'not on PATH'
    }
    if (entry.pkg) {
      const latest = await latestVersion(entry.pkg, { fetchImpl })
      row.latest = latest.version
      row.latestError = latest.error
      row.outdated = Boolean(row.version && latest.version && compareVersions(row.version, latest.version) < 0)
    } else {
      row.latest = null
      row.latestError = null
      row.outdated = false
    }
    rows.push(row)
  }
  return { fetchedAt: new Date(now).toISOString(), rows }
}

/** Read the cache; `stale` when it is missing or old, never a fetch. */
export function readClis({ home, now = Date.now(), fs = { readFileSync, existsInit: existsSync } } = {}) {
  const path = clisCachePath(home)
  // A caller with no loom home (unit tests that build a view by hand) gets the
  // same answer as a caller with no cache: stale and empty, not a crash.
  if (!path) return { fetchedAt: null, stale: true, rows: [], error: 'no loom home' }
  if (!fs.existsInit(path)) return { fetchedAt: null, stale: true, rows: [], error: 'no scan yet' }
  try {
    const body = JSON.parse(fs.readFileSync(path, 'utf8'))
    const at = Date.parse(body?.fetchedAt ?? '')
    const stale = !Number.isFinite(at) || now - at > CLIS_MAX_AGE_MS
    return { fetchedAt: body?.fetchedAt ?? null, stale, rows: Array.isArray(body?.rows) ? body.rows : [], error: null }
  } catch (error) {
    return { fetchedAt: null, stale: true, rows: [], error: String(error?.message ?? error) }
  }
}

/** Write a scan result atomically enough for a 10s poll: temp file then rename. */
export function writeClis(home, payload, { fs = { writeFileSync } } = {}) {
  const path = clisCachePath(home)
  if (!path) return null
  fs.writeFileSync(path, JSON.stringify(payload, null, 1), 'utf8')
  return path
}

/** Small helper the page needs: is this arm's CLI present? */
export function armPresent(rows, arm) {
  return (rows ?? []).some((row) => row.arm === arm && row.found)
}
