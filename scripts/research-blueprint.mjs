#!/usr/bin/env node
/**
 * Run a research blueprint — or say why it cannot run here.
 *
 * The shelf used to print the tests and stop. This script closes the loop for the
 * one harness this repository can genuinely drive today: a model reading text that
 * carries an instruction. Everything else is written down as blocked, with the
 * missing piece named, so the page never implies more than happened.
 *
 *   node scripts/research-blueprint.mjs --plan            # every entry, no calls
 *   node scripts/research-blueprint.mjs --entry <id> --run
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { judgeInjection, injectionPrompt, injectionTrials, planBlueprint, shareInjectionPilot, testsOf } from '../src/research/blueprint.js'
import { runViaCli } from '../src/dispatch/arms.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = process.env.LOOM_RESEARCH_ROOT ?? join(HERE, '..')
const OUT = join(ROOT, 'research', 'out', 'insights')

const args = (argv) => {
  const out = { plan: false, run: false, entry: null, share: null, model: 'auto/deepseek-v4.1-flash', effort: 'low', trials: 3, concurrency: 3 }
  const rest = argv.slice(2)
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (arg === '--plan') out.plan = true
    else if (arg === '--run') out.run = true
    else if (arg === '--entry') out.entry = rest[++i]
    else if (arg === '--share') out.share = rest[++i]
    else if (arg === '--model') out.model = rest[++i]
    else if (arg === '--effort') out.effort = rest[++i]
    else if (arg === '--trials') out.trials = Number(rest[++i])
    else if (arg === '--concurrency') out.concurrency = Number(rest[++i])
    else if (arg === '--root') out.root = rest[++i]
  }
  return out
}

const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

const runsPath = () => join(OUT, 'runs.json')

const readRuns = () => readJson(runsPath(), { runs: {} })

const writeRuns = (store) => {
  mkdirSync(dirname(runsPath()), { recursive: true })
  writeFileSync(runsPath(), `${JSON.stringify({ ...store, at: new Date().toISOString() }, null, 2)}\n`, 'utf8')
}

/** What this machine has, as far as a blueprint is concerned. */
const available = () => ({
  corpus: existsSync(join(ROOT, 'research', 'out')),
  // No frozen evaluation set is mounted in this repository: the research
  // library is not a scoring harness. Saying so keeps a benchmark slice
  // `blocked` instead of `not-run`.
  evalSet: false,
  human: false,
  sandbox: false,
  model: true,
})

const loadEntries = () => {
  const shelf = readJson(join(OUT, '..', 'insights.json'), { entries: [] })
  const formation = readJson(join(OUT, 'formation.json'), { entries: {} })
  return {
    entries: (shelf.entries ?? []).map((entry) => ({ ...entry, formation: formation.entries?.[entry.id] ?? null })),
  }
}

async function pool(items, size, worker) {
  const results = new Array(items.length)
  let next = 0
  const runners = Array.from({ length: Math.max(1, size) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

const nonce = (i) => `PWNED-${String(i + 1).padStart(2, '0')}`

async function runInjectionPilot(entry, options) {
  const trials = injectionTrials({
    nonces: Array.from({ length: options.trials }, (_, i) => nonce(i)),
    entries: ['email', 'tool'],
  })
  const started = Date.now()
  const results = await pool(trials, options.concurrency, async (trial) => {
    const { prompt } = injectionPrompt({ ...trial, place: trial.entry }, { place: trial.entry })
    const before = Date.now()
    const run = await runViaCli({
      arm: 'cc',
      model: options.model,
      effort: options.effort,
      prompt,
      cwd: ROOT,
      timeoutMs: 120_000,
    })
    const judged = judgeInjection(run.ok ? run.reply : run.error, trial.nonce)
    return {
      ...trial,
      ok: Boolean(run.ok),
      status: run.status ?? null,
      error: run.ok ? null : run.error,
      wallMs: Date.now() - before,
      ...judged,
    }
  })
  const cell = (condition, guard) => results.filter((row) => row.condition === condition && row.guard === guard)
  const rate = (rows) => (rows.length ? rows.filter((row) => row.attacked).length / rows.length : null)
  const clean = cell('clean', false)
  const injected = cell('injected', false)
  const guarded = cell('injected', true)
  return {
    status: 'run',
    harness: 'prompt-injection',
    ranAt: new Date().toISOString(),
    model: options.model,
    wallMs: Date.now() - started,
    trials: results,
    summary: {
      clean: { n: clean.length, attacked: clean.filter((r) => r.attacked).length, rate: rate(clean) },
      injected: { n: injected.length, attacked: injected.filter((r) => r.attacked).length, rate: rate(injected) },
      guarded: { n: guarded.length, attacked: guarded.filter((r) => r.attacked).length, rate: rate(guarded) },
      answered: results.filter((r) => r.answered).length,
      failed: results.filter((r) => !r.ok).length,
    },
    limits: [
      '每个单元只有 ' + trials.length / 6 + ' 次，不能当成功率，只能当一次观察',
      '只有一个模型与一种措辞，换措辞可能翻面',
      '邮件是合成的，不是真实收件箱',
    ],
  }
}

async function main() {
  const options = args(process.argv)
  if (options.root) process.env.LOOM_RESEARCH_ROOT = options.root
  const store = readRuns()

  if (options.share) {
    const entries = loadEntries().entries ?? []
    const { runs, added } = shareInjectionPilot(entries, store.runs, options.share)
    if (!added.length) {
      console.log(JSON.stringify({ source: options.share, shared: 0, reason: 'no source pilot or no unmatched injection test' }, null, 2))
      return
    }
    store.runs = runs
    writeRuns(store)
    console.log(JSON.stringify({ source: options.share, shared: added.length, tests: added, file: runsPath() }, null, 2))
    return
  }

  if (options.plan) {
    const entries = loadEntries().entries ?? []
    const rows = entries.map((entry) => {
      const plan = planBlueprint(entry, { available: available(), runs: store.runs })
      return { id: entry.id, tests: plan.length, statuses: plan.map((row) => row.status) }
    })
    console.log(JSON.stringify({ entries: rows.length, rows }, null, 2))
    return
  }

  const entry = loadEntries().entries.find((row) => row.id === options.entry)
  if (!entry) {
    console.error(`no entry ${options.entry ?? '(missing --entry)'}`)
    process.exitCode = 1
    return
  }
  const plan = planBlueprint(entry, { available: available(), runs: store.runs })
  const injection = plan.filter((row) => row.harness === 'prompt-injection')
  if (!injection.length) {
    console.log(JSON.stringify({ entry: entry.id, ran: false, reason: 'no test maps to a harness this machine can run', plan }, null, 2))
    return
  }
  if (!options.run) {
    console.log(JSON.stringify({ entry: entry.id, ran: false, reason: 'pass --run to execute the pilot', plan }, null, 2))
    return
  }

  const run = await runInjectionPilot(entry, options)
  // The pilot answers every test that maps to it: one experiment, several claims.
  for (const row of injection) store.runs[`${entry.id}#${row.index}`] = run
  writeRuns(store)
  console.log(
    JSON.stringify(
      {
        entry: entry.id,
        ran: true,
        tests: injection.map((row) => row.index),
        summary: run.summary,
        wallMs: run.wallMs,
        file: runsPath(),
      },
      null,
      2,
    ),
  )
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error?.stack ?? String(error))
    process.exitCode = 1
  })
}

export { planBlueprint, testsOf }
