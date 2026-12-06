// Writes the "how this idea formed" text for each entry.
//
// One batch per handful of entries, each batch checked before it is written: every citation has to
// exist in that entry's own evidence. A batch that fails the check is retried once with the errors
// appended, then skipped and reported. Resumable — an entry already written is not written again.
//
// Usage:
//   node scripts/research-form.mjs [--model auto/deepseek-v4.1-flash] [--batch 3] [--only ins-xxx]
//        [--dry] [--force]

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runViaCli } from '../src/dispatch/arms.js'
import { checkFormation, factPack, renderFormationPrompt, yearsFromWorks } from '../src/research/formation.js'
import { expandMember } from '../src/research/excerpt.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOME = path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh', 'loom')
const OUT = path.join(ROOT, 'research', 'out', 'insights')

// The claim's stored sentence stops mid-clause; the snapshot it was cut from does not. Giving the
// writer the whole sentence is the difference between "Prompt injection has been dub" and a fact.
export function loadEvidenceHashes(home = HOME) {
  const map = new Map()
  try {
    for (const line of fs.readFileSync(path.join(home, 'research', 'ledger', 'index.jsonl'), 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const record = JSON.parse(line)
        if (record?.id && record?.hash) map.set(record.id, record.hash)
      } catch {}
    }
  } catch {}
  return map
}

export function widenEntry(entry, { home = HOME, hashes } = {}) {
  const evidenceHashes = hashes || loadEvidenceHashes(home)
  return {
    ...entry,
    members: (entry.members || []).map((member) => expandMember(member, { home, evidenceHashes })),
  }
}

export function loadYears(root = ROOT) {
  return yearsFromWorks(root, {
    listDir: (dir) => fs.readdirSync(dir),
    readFile: (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8'),
  })
}

export function batches(entries, size) {
  const out = []
  for (let index = 0; index < entries.length; index += size) out.push(entries.slice(index, index + size))
  return out
}

export function mergeFormation(store, formation, { by, at = Date.now() }) {
  const next = { ...(store || {}), by: by || store?.by || null, at, entries: { ...((store || {}).entries || {}) } }
  for (const [id, value] of Object.entries(formation || {})) next.entries[id] = value
  return next
}

export function formationPath(root = ROOT) {
  return path.join(root, 'research', 'out', 'insights', 'formation.json')
}

export function readStore(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return { entries: {} }
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const flag = (name, fallback) => {
    const at = argv.indexOf('--' + name)
    return at === -1 ? fallback : argv[at + 1]
  }
  const model = flag('model', 'auto/deepseek-v4.1-flash')
  const batchSize = Number(flag('batch', '3')) || 3
  const only = flag('only', null)
  const dry = argv.includes('--dry')
  const force = argv.includes('--force')

  const store = readStore(formationPath(ROOT))
  const insights = JSON.parse(fs.readFileSync(path.join(ROOT, 'research', 'out', 'insights.json'), 'utf8'))
  const years = loadYears(ROOT)
  let entries = insights.entries
  if (only) entries = entries.filter((entry) => entry.id === only)
  const todo = force ? entries : entries.filter((entry) => !store.entries?.[entry.id])
  if (!todo.length) {
    console.log(JSON.stringify({ ok: true, message: 'every entry already has a formation', written: Object.keys(store.entries || {}).length }, null, 1))
    return
  }
  const hashes = loadEvidenceHashes(HOME)
  const packs = todo.map((entry) => factPack(widenEntry(entry, { home: HOME, hashes }), { years }))
  if (dry) {
    console.log(renderFormationPrompt(packs.slice(0, batchSize)))
    return
  }
  let written = 0
  const failed = []
  for (const batch of batches(packs, batchSize)) {
    const prompt = renderFormationPrompt(batch)
    let attempt = await runViaCli({ arm: 'cc', model, effort: 'high', cwd: ROOT, prompt, timeoutMs: 12 * 60_000 })
    let check = attempt.ok ? checkFormation(attempt.reply, batch) : { ok: false, errors: [attempt.error || 'the CLI did not answer'], formation: null }
    if (!check.ok) {
      const retryPrompt = prompt + '\n\n上一次的输出没有通过检查，问题如下，请只输出修正后的 JSON：\n' + check.errors.map((error) => '- ' + error).join('\n')
      attempt = await runViaCli({ arm: 'cc', model, effort: 'high', cwd: ROOT, prompt: retryPrompt, timeoutMs: 12 * 60_000 })
      check = attempt.ok ? checkFormation(attempt.reply, batch) : { ok: false, errors: [attempt.error || 'the CLI did not answer'], formation: null }
    }
    if (!check.ok) {
      failed.push({ ids: batch.map((pack) => pack.id), errors: check.errors })
      console.error('batch failed: ' + batch.map((pack) => pack.id).join(', ') + ' — ' + check.errors.join('; '))
      continue
    }
    const merged = mergeFormation(readStore(formationPath(ROOT)), check.formation, { by: model })
    fs.writeFileSync(formationPath(ROOT), JSON.stringify(merged, null, 1))
    written += Object.keys(check.formation).length
    console.log('wrote ' + Object.keys(check.formation).join(', '))
  }
  console.log(JSON.stringify({ ok: failed.length === 0, written, failed, total: Object.keys(readStore(formationPath(ROOT)).entries || {}).length }, null, 1))
  if (failed.length) process.exitCode = 1
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) await main()
