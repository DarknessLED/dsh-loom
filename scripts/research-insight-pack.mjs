// Build the packs a model is asked to turn into insights, and check its answers.
//
//   node scripts/research-insight-pack.mjs --direction r2-score-noise
//   node scripts/research-insight-pack.mjs --all --out research/out/packs
//   node scripts/research-insight-pack.mjs --check research/out/insights/r2-score-noise.insights.json
//
// The pack is cheap and deterministic; the model call is the expensive part, so
// it happens outside this script (any CLI or API can consume the JSON). What
// stays here is the part that must not be creative: which claims go in, and
// whether the answer's quotations are real.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { claimRecords } from '../src/research/insights.js'
import { checkInsights, claimIndex, readInsightFile, renderPrompt, threadPack } from '../src/research/insight-file.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

function argOf(argv, name, fallback) {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

function directionMap(root) {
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
    for (const work of parsed?.works ?? []) if (work && typeof work.id === 'string') out[work.id] = slug
  }
  return out
}

function main() {
  const argv = process.argv.slice(2)
  const home = argOf(argv, '--home', join(homedir(), '.dsh', 'loom'))
  const outDir = join(ROOT, 'research', 'out', 'packs')
  const maxClaims = Number(argOf(argv, '--max-claims', '24'))

  if (argv.includes('--check')) {
    const file = argOf(argv, '--check', '')
    const insights = readInsightFile(file)
    if (insights === null) {
      process.stderr.write(`cannot read ${file}\n`)
      process.exitCode = 2
      return
    }
    const report = checkInsights(insights, { claims: claimIndex(home) })
    process.stdout.write(`${report.ok ? 'ok' : 'refused'} · ${report.insights} insights\n`)
    for (const p of report.problems) process.stdout.write(`  - ${p}\n`)
    if (!report.ok) process.exitCode = 1
    return
  }

  const directions = directionMap(ROOT)
  const claims = claimRecords({ home, directionOf: (arxivId) => directions[arxivId] ?? null })
  const only = []
  for (let i = 0; i < argv.length; i += 1) if (argv[i] === '--direction' && argv[i + 1]) only.push(argv[i + 1])
  const wanted = argv.includes('--all')
    ? [...new Set(claims.map((c) => c.paper ?? 'other'))].sort()
    : only.length
      ? only
      : ['r2-score-noise']
  mkdirSync(outDir, { recursive: true })
  for (const slug of wanted) {
    const group = claims.filter((c) => (c.paper ?? 'other') === slug)
    if (!group.length) {
      process.stdout.write(`${slug}: no claims\n`)
      continue
    }
    const pack = threadPack({ direction: slug, claims: group, maxClaims })
    writeFileSync(join(outDir, `${slug}.pack.json`), `${JSON.stringify(pack, null, 2)}\n`)
    writeFileSync(join(outDir, `${slug}.prompt.txt`), renderPrompt(pack))
    process.stdout.write(`${slug}: ${pack.claims.length}/${pack.total} claims · ${pack.papers.length} papers → ${slug}.prompt.txt\n`)
  }
  process.stdout.write(`packs in ${outDir}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main()
