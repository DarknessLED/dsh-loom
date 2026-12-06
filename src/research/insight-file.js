// The insight prompt, as a file instead of a string in a script.
//
// InsightPro's pipeline is worth copying for one thing: it does not ask a model
// to summarise papers, it asks for a claim about a *thread* and then makes the
// model hand over the evidence and the counter-evidence. Three things in their
// design are load-bearing and cheap to steal:
//
//   1. the unit is a thread, not a paper — "what changed across these works";
//   2. an insight must say what would make it false (`rules_out`, `scope`);
//   3. evidence and counter-evidence are separate lists, so a model that found
//      no counter-evidence has to say so instead of quietly omitting the field.
//
// What we do differently, because we have it and they do not: every insight
// must cite claim ids that already exist in the ledger, and every quoted span
// must appear in that claim's stored quote. A model can still be wrong about
// what the thread means; it cannot invent the sentence it is standing on.
//
//   node tests/self60/an-insight-must-cite-a-claim.test.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** The three kinds, from the distinction that makes an insight actionable. */
export const INSIGHT_KINDS = ['method', 'taste', 'anomaly']

/** The prompt is a constant, next to the code that checks its output. */
export const INSIGHT_INSTRUCTIONS = `You are given a thread: a group of claims, each already verified verbatim against a paper's stored bytes, plus the papers they came from.

Write at most three insights. An insight is not a summary of the thread — it is what the thread lets you say that no single paper says.

Rules, all enforced afterwards:
1. "statement": one sentence, your own words, about the thread. Not a quotation.
2. "kind": "method" (what to do, with its conditions and cost), "taste" (what not to do, and what that rules out) or "anomaly" (where the evidence does not add up, or two claims conflict).
3. "evidence": at least three entries {claimId, quote}. Every claimId must exist in the thread. Every quote must be copied character for character from that claim's own quotation.
4. "counter_evidence": entries in the same shape, or the single entry {"searched": false, "why": "..."} if you did not look. An empty list is a claim that you searched and found nothing.
5. "scope": at least one sentence naming where this stops being true.
6. "rules_out": what this makes pointless to try.
7. "turns_on": the single observation that would make you withdraw it.
8. If the thread does not support an insight, return {"insights": []}. An empty answer is a valid answer; a padded one is not.

Return JSON: {"insights": [...]} and nothing else.`

/**
 * One thread per direction, or per rare-term group when the direction is large.
 *
 * The pack is deliberately dumb: grouping is lexical and repeatable, and the
 * prompt does the interpreting. If grouping were a model call too, a wrong
 * insight and a wrong grouping would be indistinguishable after the fact.
 */
export function threadPack({ direction, claims, entries = [], maxClaims = 24 } = {}) {
  const list = (Array.isArray(claims) ? claims : []).filter((c) => c && typeof c.id === 'string')
  const chosen = list.slice(0, maxClaims).map((c) => ({
    claimId: c.id,
    paper: c.arxivId ?? null,
    locator: c.locator ?? null,
    text: c.sentence ?? c.text ?? '',
    quote: Array.isArray(c.quotes) ? (c.quotes[0] ?? null) : null,
  }))
  const papers = new Map()
  for (const c of list) if (c.arxivId) papers.set(c.arxivId, c.paperTitle || c.title || c.arxivId)
  return {
    direction: direction ?? null,
    claims: chosen,
    papers: [...papers.entries()].map(([arxivId, title]) => ({ arxivId, title })),
    candidateThreads: (Array.isArray(entries) ? entries : []).slice(0, 8).map((e) => ({
      id: e.id,
      statement: e.statement,
      paperCount: e.paperCount,
      memberIds: (e.members ?? []).map((m) => m.id),
    })),
    truncated: list.length > chosen.length,
    total: list.length,
  }
}

/** Render the prompt a model actually receives: instructions + pack. */
export function renderPrompt(pack) {
  return `${INSIGHT_INSTRUCTIONS}\n\nThread JSON:\n${JSON.stringify(pack, null, 2)}\n`
}

function readJsonl(file) {
  if (!existsSync(file)) return []
  const out = []
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      out.push(JSON.parse(line))
    } catch {}
  }
  return out
}

/** The ledger as a map id → claim, the only thing an insight may cite. */
export function claimIndex(home) {
  const rows = readJsonl(join(home, 'research', 'ledger', 'claims.jsonl'))
  const out = new Map()
  for (const row of rows) if (row && typeof row.id === 'string') out.set(row.id, row)
  return out
}

/** A stable address for an insight: its evidence ids, sorted. */
export function derivedId(ins) {
  const ids = (Array.isArray(ins?.evidence) ? ins.evidence : [])
    .map((row) => (row && typeof row.claimId === 'string' ? row.claimId : ''))
    .filter(Boolean)
    .sort()
  const stamp = ids.join('-') || String(ins?.statement ?? '').slice(0, 40)
  let h = 0
  for (let i = 0; i < stamp.length; i += 1) h = (Math.imul(31, h) + stamp.charCodeAt(i)) | 0
  return `ins-${(h >>> 0).toString(16)}`
}

function quoteCarried(claim, quote) {
  const hay = [String(claim.text ?? ''), ...(Array.isArray(claim.quotes) ? claim.quotes : [])].join('\n')
  const needle = String(quote ?? '').trim()
  if (!needle) return false
  // Whitespace in HTML-derived text collapses and expands between runs; the
  // characters must match, the spacing need not.
  const squash = (s) => s.replace(/\s+/g, ' ').trim()
  return squash(hay).includes(squash(needle))
}

/**
 * Check one insight file against the ledger.
 *
 * Returns every problem it finds rather than the first: a model that got the
 * quotes right and the scope empty should be told both, once.
 */
export function checkInsights(insights, { claims } = {}) {
  const index = claims instanceof Map ? claims : new Map()
  const problems = []
  const list = Array.isArray(insights) ? insights : []
  if (!list.length) problems.push('the file has no insights (an empty answer must say so explicitly)')
  const seen = new Set()
  for (const [i, ins] of list.entries()) {
    const at = ins && typeof ins.id === 'string' ? ins.id : `#${i}`
    if (!ins || typeof ins !== 'object') {
      problems.push(`${at}: not an object`)
      continue
    }
    // An id is derived from what the insight stands on, not asked of the model:
    // the same statement over the same claims must keep the same address, and a
    // model-invented id is one more thing nobody can check.
    const id = typeof ins.id === 'string' && ins.id.trim() ? ins.id.trim() : derivedId(ins)
    if (seen.has(id)) problems.push(`${at}: duplicate id`)
    else seen.add(id)
    if (typeof ins.statement !== 'string' || ins.statement.trim().length < 24) {
      problems.push(`${at}: statement missing or too short to be a claim`)
    }
    if (!INSIGHT_KINDS.includes(ins.kind)) problems.push(`${at}: kind must be one of ${INSIGHT_KINDS.join(', ')}`)
    const evidence = Array.isArray(ins.evidence) ? ins.evidence : []
    if (evidence.length < 3) problems.push(`${at}: ${evidence.length} evidence rows, three are required`)
    for (const row of evidence) {
      const id = row && typeof row.claimId === 'string' ? row.claimId : null
      if (!id) {
        problems.push(`${at}: an evidence row has no claimId`)
        continue
      }
      const claim = index.get(id)
      if (!claim) {
        problems.push(`${at}: cites ${id}, which is not in the ledger`)
        continue
      }
      if (!quoteCarried(claim, row.quote)) problems.push(`${at}: the quote for ${id} is not in that claim's stored bytes`)
    }
    const counter = ins.counter_evidence
    if (!Array.isArray(counter)) {
      problems.push(`${at}: counter_evidence must be a list (use [{searched:false}] if you did not look)`)
    } else if (counter.length === 0) {
      // Empty is only a claim if it is written as one; the prompt accepts a
      // silence, but it has to be deliberate.
      problems.push(`${at}: counter_evidence is empty — say {searched:false, why:'...'} or cite what you found`)
    } else if (counter.length === 1 && counter[0] && counter[0].searched === false) {
      if (typeof counter[0].why !== 'string' || !counter[0].why.trim()) {
        problems.push(`${at}: a skipped counter-evidence search has to say why`)
      }
    } else {
      for (const row of counter) {
        const id = row && typeof row.claimId === 'string' ? row.claimId : null
        if (!id) {
          problems.push(`${at}: a counter-evidence row has no claimId`)
          continue
        }
        const claim = index.get(id)
        if (!claim) problems.push(`${at}: counter-evidence cites ${id}, which is not in the ledger`)
        else if (!quoteCarried(claim, row.quote)) problems.push(`${at}: the counter-evidence quote for ${id} does not match`)
      }
    }
    // A model writes "scope" as a sentence, not a list of sentences. Both are a
    // real answer; an empty one is not.
    const scope = typeof ins.scope === 'string' ? [ins.scope] : Array.isArray(ins.scope) ? ins.scope : []
    if (!scope.some((s) => typeof s === 'string' && s.trim())) {
      problems.push(`${at}: scope needs at least one sentence naming where it stops holding`)
    }
    if (typeof ins.turns_on !== 'string' || !ins.turns_on.trim()) {
      problems.push(`${at}: turns_on missing — an insight with no failure condition is a slogan`)
    }
  }
  return { ok: problems.length === 0, problems, insights: list.length, ids: [...seen] }
}

/** Every insight file under `<root>/research/out/insights/`. */
export function insightFiles(root) {
  const dir = join(root, 'research', 'out', 'insights')
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir)
      .filter((n) => n.endsWith('.insights.json'))
      .map((n) => ({ slug: n.slice(0, -'.insights.json'.length), file: join(dir, n) }))
      .sort((a, b) => a.slug.localeCompare(b.slug))
  } catch {
    return []
  }
}

export function readInsightFile(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(parsed?.insights) ? parsed.insights : []
  } catch {
    return null
  }
}
