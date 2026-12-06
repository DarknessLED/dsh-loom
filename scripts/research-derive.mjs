/**
 * Write the derivation of every entry to one file the panel reads.
 *
 * The derivation is arithmetic over the ledger, so it is computed here rather
 * than in the request path: a page that recomputed 1,987 similarities per view
 * would make the shelf feel broken, and a derivation that only exists while the
 * server is up is not a record.
 *
 * Usage:
 *   node scripts/research-derive.mjs [--home <dir>] [--root <dir>] [--out <file>]
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { claimRecords } from '../src/research/insights.js'
import { corpusNotes, counterEvidence, deriveSteps, thresholdSplit } from '../src/research/analysis.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function readJson(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function listSurveyWorks(root) {
  const out = join(root, 'research', 'out')
  if (!existsSync(out)) return 0
  let total = 0
  for (const name of readdirSafe(out)) {
    if (!/^work-[^.]+\.json$/.test(name)) continue
    const parsed = readJson(join(out, name))
    total += Array.isArray(parsed?.works) ? parsed.works.length : 0
  }
  return total
}

function readdirSafe(dir) {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** arXiv id → direction slug, taken from the per-direction work files. */
function paperDirections(root) {
  const out = join(root, 'research', 'out')
  const map = {}
  for (const name of readdirSafe(out)) {
    if (!/^work-[^.]+\.json$/.test(name)) continue
    const parsed = readJson(join(out, name))
    const slug = parsed?.slug ?? name.slice(5, -5)
    for (const work of Array.isArray(parsed?.works) ? parsed.works : []) {
      if (work?.id) map[work.id] = slug
    }
  }
  return map
}

/** Every direction file, keyed by slug, for the corpus note. Missing is empty. */
function listDirections(root) {
  const dir = join(root, 'directions')
  const out = {}
  for (const name of readdirSafe(dir)) {
    if (!/^[a-z0-9-]+\.json$/.test(name) || name.includes('.works.')) continue
    const parsed = readJson(join(dir, name))
    if (parsed && typeof parsed === 'object') out[name.slice(0, -5)] = parsed
  }
  return out
}

export function buildDerivation({ home = join(homedir(), '.dsh', 'loom'), root = ROOT, threshold = 0.2 } = {}) {
  const insights = readJson(join(root, 'research', 'out', 'insights.json'), { entries: [] })
  const entries = Array.isArray(insights?.entries) ? insights.entries : []
  // Claims carry the direction of their paper so the derivation can use the
  // direction as the baseline for "this word is boilerplate": the ledger as a
  // whole is too broad a yardstick, and printing "large language models" as an
  // entry's subject is the same failure as printing no derivation at all.
  const directionOf = paperDirections(root)
  const claims = claimRecords({ home, directionOf: (arxivId) => directionOf[arxivId] ?? null })
  const unlocated = claims.filter((claim) => !claim.locator).length
  const directions = listDirections(root)
  const out = {}
  for (const entry of entries) {
    if (!entry?.id) continue
    // Group against its own direction, not the whole shelf: an entry is carved
    // out of one direction's claims, so that is the corpus whose boilerplate it
    // has to be read against.
    const pool = entry.direction ? claims.filter((claim) => claim.paper === entry.direction) : claims
    const scope = pool.length >= 8 ? pool : claims
    // Counters are searched across the whole ledger, not only this entry's direction: a
    // contradiction that lives in another field is exactly the one a same-direction search
    // would miss, and missing it is how a shelf turns into a hall of agreement.
    const counter = counterEvidence(entry, claims, { threshold })
    out[entry.id] = {
      steps: deriveSteps(entry, { threshold, counter, pool: scope }),
      counter,
      split: thresholdSplit(entry.members ?? [], threshold),
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    threshold,
    corpus: {
      claims: claims.length,
      unlocated,
      entries: entries.length,
      works: listSurveyWorks(root),
      unmappedPapers: new Set(claims.filter((claim) => !claim.paper && claim.arxivId).map((claim) => claim.arxivId)).size,
      directions: Object.keys(directions).length,
      notes: corpusNotes({
        directions,
        claims: claims.length,
        entries: entries.length,
        works: listSurveyWorks(root),
        unlocated,
        unmappedPapers: new Set(claims.filter((claim) => !claim.paper && claim.arxivId).map((claim) => claim.arxivId)).size,
      }),
    },
    entries: out,
  }
}

function flag(argv, name, fallback = null) {
  const at = argv.indexOf(name)
  if (at === -1) return fallback
  const next = argv[at + 1]
  if (!next || next.startsWith('--')) throw new Error(`${name} needs a value`)
  return next
}

function main() {
  const argv = process.argv.slice(2)
  const home = flag(argv, '--home', join(homedir(), '.dsh', 'loom'))
  const root = flag(argv, '--root', ROOT)
  const outFlag = flag(argv, '--out', null)
  const outFile = outFlag
    ? isAbsolute(outFlag)
      ? outFlag
      : join(root, outFlag)
    : join(root, 'research', 'out', 'insights', 'derivation.json')
  const payload = buildDerivation({ home, root })
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  const withCounter = Object.values(payload.entries).filter((item) => item.counter?.total > 0).length
  process.stdout.write(
    `derivation: ${Object.keys(payload.entries).length} entries · ${payload.corpus.claims} claims · ` +
      `${withCounter} entries with a counter-example → ${outFile}\n`,
  )
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
