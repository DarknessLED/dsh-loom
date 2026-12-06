// Build the insight library from the ledger: 1,987 verified claims → entries.
//
//   node scripts/research-insights.mjs [--home <dsh home>] [--out <dir>] [--doc <file>]
//
// The output is three things a reader can use without opening 1,987 rows:
// `insights.json` (the entries, machine-readable), `<direction>.md` (one page
// per direction, the same five sections as a work record) and `INDEX.md`.
//
// Nothing here calls a model. Every sentence in the output is a claim someone
// already verified against stored bytes — the grouping is lexical and the same
// ledger must produce the same library, or "why are these two together" has no
// answer that survives a rerun.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildInsights, renderEntryMarkdown } from '../src/research/insights.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

function argOf(argv, name, fallback) {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

/** arXiv id → direction slug, from the committed work libraries. */
export function directionMap(root) {
  const dir = join(root, 'research', 'out')
  const out = {}
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (!/^work-[^.]+\.json$/.test(name)) continue
    const slug = name.slice(5, -5)
    let parsed
    try {
      parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'))
    } catch {
      continue
    }
    for (const work of parsed?.works ?? []) {
      if (work && typeof work.id === 'string') out[work.id] = slug
    }
  }
  // The library keeps a dozen works per direction; the survey saw three hundred
  // candidates. A claim from a paper the survey read but the library clipped is
  // still a claim about that field, and without this it fell into "no direction"
  // and was dropped from every entry.
  for (const name of readdirSync(dir)) {
    if (!/^[a-z0-9-]+\.survey\.json$/.test(name)) continue
    const slug = name.slice(0, -'.survey.json'.length)
    let parsed
    try {
      parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'))
    } catch {
      continue
    }
    for (const paper of parsed?.b?.papers ?? []) {
      if (paper && typeof paper.id === 'string' && !out[paper.id]) out[paper.id] = slug
    }
  }
  return out
}

export function renderIndex(built, { date = '' } = {}) {
  const lines = [
    '# The library, as entries',
    '',
    `${built.claims} verified claims grouped into ${built.entries.length} entries across ${built.directions} directions${date ? `, built ${date}` : ''}.`,
    '',
    '| statement | kind | papers | members |',
    '| --- | --- | --- | --- |',
  ]
  for (const entry of built.entries) {
    const text = String(entry.statement).replace(/\|/g, '\\|').slice(0, 120)
    lines.push(`| [${text}](insights/${entry.id}.md) | ${entry.kind} | ${entry.paperCount} | ${entry.members.length} |`)
  }
  lines.push('')
  lines.push('## How to read this')
  lines.push('')
  lines.push('Each row is a **group of claims**, not a summary: the statement is one member sentence copied verbatim, and the paper count can be unpacked into the member list on the entry page. Grouping is by shared rare words — it is deterministic and it can be wrong, which is why every member keeps its own quotation and arXiv id.')
  return lines.join('\n')
}

function countBy(entries, key) {
  const out = new Map()
  for (const e of entries) out.set(e[key], (out.get(e[key]) ?? 0) + 1)
  return [...out.entries()].sort((a, b) => b[1] - a[1])
}

function main() {
  const argv = process.argv.slice(2)
  const home = argOf(argv, '--home', join(homedir(), '.dsh', 'loom'))
  const outDir = argOf(argv, '--out', join(ROOT, 'research', 'out'))
  const doc = argOf(argv, '--doc', '')
  const threshold = Number(argOf(argv, '--threshold', '0.2'))
  const minMembers = Number(argOf(argv, '--min-members', '3'))
  const maxEntries = Number(argOf(argv, '--max-entries', '60'))

  const directions = directionMap(ROOT)
  const built = buildInsights({ home, directions, threshold, minMembers, maxEntries, minPapers: 2 })
  mkdirSync(outDir, { recursive: true })
  mkdirSync(join(outDir, 'insights'), { recursive: true })

  const payload = {
    builtAt: Date.now(),
    claims: built.claims,
    directions: built.directions,
    skipped: built.skipped ?? 0,
    unassigned: built.unassigned ?? 0,
    threshold,
    minMembers,
    entries: built.entries,
  }
  writeFileSync(join(outDir, 'insights.json'), `${JSON.stringify(payload, null, 2)}\n`)
  for (const entry of built.entries) {
    writeFileSync(join(outDir, 'insights', `${entry.id}.md`), `${renderEntryMarkdown(entry)}\n`)
  }
  const today = new Date().toISOString().slice(0, 10)
  const index = renderIndex(built, { date: today })
  writeFileSync(join(outDir, 'insights', 'INDEX.md'), `${index}\n`)
  if (doc) {
    mkdirSync(dirname(resolve(ROOT, doc)), { recursive: true })
    writeFileSync(resolve(ROOT, doc), `${index}\n`)
  }

  const kinds = countBy(built.entries, 'kind')
  const coverage = built.entries.reduce((n, e) => n + e.paperCount, 0)
  process.stdout.write(
    `claims ${built.claims} · entries ${built.entries.length} · directions ${built.directions} · ` +
      `papers in entries ${coverage} · kinds ${kinds.map(([k, n]) => `${k}=${n}`).join(' ')}\n`,
  )
  for (const [direction, n] of countBy(built.entries, 'direction').slice(0, 12)) {
    process.stdout.write(`  ${direction ?? 'other'}: ${n} entries\n`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main()
