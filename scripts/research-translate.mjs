/**
 * Translate an entry's statement and its quotations into Chinese, once.
 *
 * The shelf's promise is that a quoted sentence can be checked against the bytes
 * the ledger stored, and a translation breaks that promise if it is allowed to
 * stand in for the original. So the translation is written beside the quotation,
 * never over it, and it is stored in its own file with the model that produced
 * it: a reader can see which sentences are a person's words and which are a
 * model's reading of them.
 *
 * Usage:
 *   node scripts/research-translate.mjs [--home <dir>] [--root <dir>] [--batch 4]
 *                                       [--model auto/deepseek-v4.1-flash] [--dry]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runViaCli } from '../src/dispatch/arms.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function readJson(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function argOf(argv, name, fallback = null) {
  const at = argv.indexOf(name)
  if (at === -1) return fallback
  const next = argv[at + 1]
  if (!next || next.startsWith('--')) throw new Error(`${name} needs a value`)
  return next
}

const INSTRUCTIONS = `You translate research sentences from English into Simplified Chinese.

Rules:
- Translate literally and completely. Do not summarise, do not add interpretation, do not drop clauses.
- Keep technical terms in the form the field uses; if a term has no settled Chinese form, keep the English word in parentheses after the Chinese.
- Keep numbers, model names, method names and citations as they are.
- The \`gloss\` is one sentence (not a translation of the whole statement): what this group of papers is actually claiming, in Chinese, at most 60 Chinese characters.
- Reply with JSON only, no prose, no code fence:
  {"entries":[{"id":"<entry id>","gloss":"<one sentence>","quotes":[{"id":"<claim id>","zh":"<translation>"}]}]}
- One \`quotes\` item per member you were given, in the same order.`

export function buildPrompt(batch) {
  const blocks = batch.map((entry) => ({
    id: entry.id,
    statement: entry.statement,
    members: (entry.members ?? []).map((member) => ({ id: member.id, sentence: member.sentence ?? member.text })),
  }))
  return `${INSTRUCTIONS}\n\nEntries:\n${JSON.stringify(blocks, null, 2)}\n`
}

/** Extract the first JSON object from a reply that may carry prose around it. */
export function parseReply(text) {
  const source = String(text ?? '')
  const start = source.indexOf('{')
  const end = source.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(source.slice(start, end + 1))
  } catch {
    return null
  }
}

/**
 * Keep only translations we can trust: non-empty strings, and for quotes only
 * ids that were actually in the batch. A hallucinated id would attach a
 * translation to a sentence it never saw.
 */
export function acceptTranslations(reply, batch) {
  const known = new Map()
  for (const entry of batch) {
    known.set(entry.id, {
      members: new Set((entry.members ?? []).map((member) => member.id)),
      gloss: '',
      quotes: new Map(),
    })
  }
  const out = { glosses: {}, quotes: {}, rejected: 0 }
  const rows = Array.isArray(reply?.entries) ? reply.entries : []
  for (const row of rows) {
    const slot = known.get(row?.id)
    if (!slot) {
      out.rejected += 1
      continue
    }
    if (typeof row.gloss === 'string' && row.gloss.trim()) slot.gloss = row.gloss.trim()
    for (const quote of Array.isArray(row.quotes) ? row.quotes : []) {
      if (!slot.members.has(quote?.id)) {
        out.rejected += 1
        continue
      }
      if (typeof quote.zh === 'string' && quote.zh.trim()) slot.quotes.set(quote.id, quote.zh.trim())
    }
  }
  for (const [id, slot] of known) {
    if (slot.gloss) out.glosses[id] = slot.gloss
    if (slot.quotes.size) out.quotes[id] = Object.fromEntries(slot.quotes)
  }
  return out
}

function missing(entry, glosses, quotes) {
  const needsGloss = !glosses[entry.id]
  const needsQuote = (entry.members ?? []).filter((member) => !quotes[member.id])
  return needsGloss || needsQuote.length > 0
}

async function main() {
  const argv = process.argv.slice(2)
  const root = argOf(argv, '--root', ROOT)
  const batchSize = Math.max(1, Number(argOf(argv, '--batch', '4')))
  const model = argOf(argv, '--model', 'auto/deepseek-v4.1-flash')
  const dry = argv.includes('--dry')
  const insights = readJson(join(root, 'research', 'out', 'insights.json'), { entries: [] })
  const glossFile = join(root, 'research', 'out', 'insights', 'gloss.json')
  const quotesFile = join(root, 'research', 'out', 'insights', 'quotes.zh.json')
  const glosses = readJson(glossFile, {}) ?? {}
  const quotes = readJson(quotesFile, {}) ?? {}

  const pending = (insights.entries ?? []).filter((entry) => missing(entry, glosses, quotes))
  if (pending.length === 0) {
    process.stdout.write('nothing to translate: every entry has a gloss and every quotation a translation\n')
    return
  }
  if (dry) {
    process.stdout.write(`would translate ${pending.length} entries in batches of ${batchSize}\n`)
    return
  }

  let done = 0
  for (let at = 0; at < pending.length; at += batchSize) {
    const batch = pending.slice(at, at + batchSize)
    const prompt = buildPrompt(batch)
    const result = await runViaCli({
      cwd: root,
      prompt,
      arm: 'cc',
      model,
      effort: 'medium',
      timeoutMs: 8 * 60_000,
    })
    if (!result || result.ok !== true || !result.reply) {
      process.stderr.write(`batch ${at / batchSize + 1} failed: ${result?.error ?? 'no reply'}\n`)
      continue
    }
    const accepted = acceptTranslations(parseReply(result.reply), batch)
    Object.assign(glosses, accepted.glosses)
    // `accepted.quotes` is entry → claim → text; the file is claim → text, so a
    // page can look a translation up without knowing which entry it came from.
    for (const byEntry of Object.values(accepted.quotes)) {
      if (!byEntry || typeof byEntry !== 'object') continue
      for (const [claimId, zh] of Object.entries(byEntry)) quotes[claimId] = zh
    }
    done += Object.keys(accepted.glosses).length
    mkdirSync(dirname(glossFile), { recursive: true })
    // Write after every batch: a long run that dies mid-way must not lose the
    // translations it already paid for.
    writeFileSync(glossFile, `${JSON.stringify(glosses, null, 2)}\n`, 'utf8')
    writeFileSync(
      quotesFile,
      `${JSON.stringify({ by: model, at: new Date().toISOString(), quotes }, null, 2)}\n`,
      'utf8',
    )
    process.stdout.write(
      `batch ${at / batchSize + 1}: +${Object.keys(accepted.glosses).length} glosses, ` +
        `${Object.keys(accepted.quotes).length} quote sets, rejected ${accepted.rejected}\n`,
    )
  }
  process.stdout.write(`done: ${done} glosses, ${Object.keys(quotes).length} translated quotations\n`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack ?? error}\n`)
    process.exitCode = 1
  })
}
