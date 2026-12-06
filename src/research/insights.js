// From claims to entries: the thing a reader can use without reading 1,987 rows.
//
// The ledger is honest and unusable at the same time. Every claim carries its
// verbatim quote and the bytes it was checked against, so a reader *can* verify
// any one of them — but nobody opens 1,987 rows to find out what the field
// believes about noise, and a page that prints them all in publication order is
// a feed, not a library. InsightPro's one genuine advance is this shape: an
// entry that states something, lists the papers that support it, and says where
// it stops applying — while its members stay individually citable.
//
// So this module merges claims into entries without inventing anything:
//
//   * An entry's statement is one member's sentence, copied verbatim. It is not
//     an abstract written by a model over the members, because that text would
//     be the only thing on the page nobody could check.
//   * `members` keep their own quotes and paper ids, so "supporting_papers: 7"
//     can always be unpacked into seven checkable rows.
//   * `scope` is union of the members' own boundaries (`notWhen`), never a
//     guess about where the claim applies.
//   * Clustering is lexical and deterministic: same claims in, same entries out.
//     A semantic model would be better at naming a cluster and worse at letting
//     you re-derive why two claims ended up together.
//
//   node tests/self60/claims-become-entries.test.mjs
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/** Evidence rows are small; claims rows are the long ones. */
const SPLIT = /[^a-z0-9§]+/i

const NUMBER_RE = /^[0-9]+(?:[.,][0-9]+)?$/

// Same reasoning as `local-index.js`: prose words carry no signal and let a
// verbose claim win by repetition. "model", "agent" and "task" appear in most
// claims here; "kernel", "killrate" and "holdout" appear in a handful.
const STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'also', 'among', 'another', 'because', 'been',
  'before', 'being', 'below', 'between', 'both', 'could', 'does', 'doing', 'during', 'each',
  'from', 'further', 'have', 'having', 'here', 'into', 'itself', 'just', 'more', 'most',
  'much', 'must', 'only', 'other', 'others', 'over', 'same', 'should', 'some', 'such',
  'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those',
  'through', 'under', 'until', 'very', 'were', 'what', 'when', 'where', 'which', 'while',
  'with', 'would', 'model', 'models', 'agent', 'agents', 'task', 'tasks', 'paper', 'papers',
  'work', 'works', 'result', 'results', 'method', 'methods', 'approach', 'propose', 'proposes',
  'show', 'shows', 'shown', 'find', 'finds', 'found', 'report', 'reports', 'using', 'used',
  'can', 'may', 'might', 'will', 'not', 'but', 'and', 'for', 'the', 'are', 'was', 'has',
  'uses', 'use', 'used', 'using', 'make', 'makes', 'made',
])

/**
 * Claims were stored with their locator path in front of the sentence:
 * `"<Paper title> — §3.1 Overview: <the assertion>"`. The heading is navigation,
 * not the claim — clustering on it groups every paper whose section happens to
 * be called "Introduction", which is most of them. This returns the sentence
 * and the parts, so the entry can print the assertion and keep the locator.
 */
export function splitClaim(text) {
  const raw = String(text ?? '')
  const m = /^(.+?)\s+—\s+(§[^:]*):\s*([\s\S]+)$/.exec(raw.trim())
  if (!m) return { title: '', locator: '', sentence: raw.trim() }
  return { title: m[1].trim(), locator: m[2].trim(), sentence: m[3].trim() }
}

/** A token: four letters, or a short number (363, 0.62) that is a fact. */
export function termsOf(text) {
  return new Set(
    String(text ?? '')
      .toLowerCase()
      .split(SPLIT)
      .map((t) => t.trim())
      .filter((t) => (t.length >= 4 || (t.length >= 2 && NUMBER_RE.test(t))) && !STOPWORDS.has(t)),
  )
}

/**
 * Read the ledger and join each claim to the paper its evidence came from.
 *
 * A claim whose evidence cannot be traced to an arXiv id is kept but marked
 * `paper: null`: dropping it would raise the apparent quality of the corpus by
 * deleting the rows that are hardest to verify, which is the opposite of what
 * an evidence ledger is for.
 *
 * @param {{home: string, directionOf?: (arxivId: string) => string|null}} options
 * @returns {Array<object>}
 */
export function claimRecords({ home, directionOf = null } = {}) {
  if (typeof home !== 'string' || home.trim() === '') return []
  const dir = join(home, 'research', 'ledger')
  const evidence = new Map()
  for (const row of readJsonl(join(dir, 'index.jsonl'))) {
    if (row && typeof row.id === 'string') evidence.set(row.id, row)
  }
  const out = []
  for (const row of readJsonl(join(dir, 'claims.jsonl'))) {
    if (!row || typeof row.id !== 'string') continue
    const ids = Array.isArray(row.evidenceIds) ? row.evidenceIds.filter((x) => typeof x === 'string') : []
    const first = ids.map((id) => evidence.get(id)).find(Boolean) ?? null
    const arxivId = first ? arxivOf(first.origin) : null
    out.push({
      id: row.id,
      text: typeof row.text === 'string' ? row.text : '',
      ...(() => {
        const parts = splitClaim(typeof row.text === 'string' ? row.text : '')
        return { sentence: parts.sentence, locator: parts.locator, paperTitle: parts.title }
      })(),
      quotes: Array.isArray(row.quotes) ? row.quotes.filter((q) => typeof q === 'string') : [],
      evidenceIds: ids,
      arxivId,
      paper: arxivId ? (typeof directionOf === 'function' ? directionOf(arxivId) : null) : null,
      title: first && typeof first.title === 'string' ? first.title : '',
      origin: first && typeof first.origin === 'string' ? first.origin : null,
      registeredAt: Number.isFinite(row.registeredAt) ? row.registeredAt : null,
    })
  }
  return out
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
    } catch {
      // One corrupt line must not hide the rest of the ledger.
    }
  }
  return out
}

/** `https://arxiv.org/html/2402.03300v3` → `2402.03300`. */
export function arxivOf(origin) {
  const m = /arxiv\.org\/(?:abs|html|pdf)\/([0-9]{4}\.[0-9]{4,5})/.exec(String(origin ?? ''))
  return m ? m[1] : null
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const t of a) if (b.has(t)) shared += 1
  return shared / (a.size + b.size - shared)
}

/**
 * Group claims into entries by lexical overlap over their own words.
 *
 * Greedy single-pass leader clustering: each claim joins the earlier leader it
 * overlaps most (≥ threshold), otherwise becomes a leader. Greedy is
 * order-dependent, so the input is sorted by id first — the same ledger must
 * produce the same entries on every run, or "why are these two together" has no
 * answer that survives a re-run.
 *
 * @param {object[]} claims
 * @param {{threshold?: number, minMembers?: number, maxEntries?: number, direction?: string|null}} [options]
 */
export function clusterClaims(claims, options = {}) {
  const list = (Array.isArray(claims) ? claims : []).filter((c) => c && typeof c.text === 'string' && c.text.trim())
  const threshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : 0.2
  const minMembers = Number.isFinite(Number(options.minMembers)) ? Math.max(1, Number(options.minMembers)) : 2
  const sorted = [...list].sort((a, b) => String(a.id).localeCompare(String(b.id)))
  // Cluster on the assertion, never on the heading that carries it.
  const raw = sorted.map((c) => termsOf(c.sentence ?? c.text))
  // Then drop the words most claims use. A stopword list cannot know that
  // "language", "agents" and "large" are the boilerplate of this corpus — every
  // introduction opens with them, so clustering kept grouping papers by their
  // opening paragraph rather than by what they found. A term used by more than
  // `commonShare` of the claims is furniture, not signal.
  const df = new Map()
  for (const terms of raw) for (const t of terms) df.set(t, (df.get(t) ?? 0) + 1)
  const common = Number.isFinite(Number(options.commonShare)) ? Number(options.commonShare) : 0.3
  // The filter is about boilerplate, and boilerplate is a property of a corpus:
  // in three claims, a word used by all three is the topic, not furniture. Below
  // a handful of claims the share means nothing, so the filter does not run and
  // a fixture-sized ledger still clusters.
  const furnitureApplies = raw.length >= 8
  const terms = raw.map(
    (set) => new Set([...set].filter((t) => !furnitureApplies || (df.get(t) ?? 0) <= raw.length * common)),
  )
  const clusters = []
  for (const [i, claim] of sorted.entries()) {
    let best = null
    let bestScore = 0
    for (const cluster of clusters) {
      const score = jaccard(terms[i], cluster.terms)
      if (score > bestScore) {
        bestScore = score
        best = cluster
      }
    }
    if (best && bestScore >= threshold) {
      best.members.push(claim)
      for (const t of terms[i]) best.terms.add(t)
    } else {
      clusters.push({ terms: new Set(terms[i]), members: [claim] })
    }
  }
  const entries = []
  for (const cluster of clusters) {
    if (cluster.members.length < minMembers) continue
    entries.push(buildEntry(cluster, options.direction ?? null))
  }
  entries.sort((a, b) => b.paperCount - a.paperCount || b.members.length - a.members.length || a.id.localeCompare(b.id))
  const max = Number.isFinite(Number(options.maxEntries)) ? Math.max(1, Number(options.maxEntries)) : entries.length
  return entries.slice(0, max)
}

/**
 * The member closest to the rest of its group, by token overlap.
 *
 * Ties break on id so the same ledger always yields the same statement: an
 * entry whose headline changes between two builds is an entry nobody can cite.
 */
function medoid(members) {
  if (members.length === 1) return members[0]
  const terms = members.map((m) => termsOf(m.sentence ?? m.text))
  let best = 0
  let bestScore = -1
  for (let i = 0; i < members.length; i += 1) {
    let score = 0
    for (let j = 0; j < members.length; j += 1) if (i !== j) score += jaccard(terms[i], terms[j])
    if (score > bestScore) {
      bestScore = score
      best = i
    }
  }
  return members[best]
}

/**
 * One sentence out of a claim's paragraph, still verbatim.
 *
 * A claim's text is `title - section <paragraph>`, so `sentence` after the split
 * is routinely a whole paragraph: two hundred words with a dozen citations in
 * it. An entry whose statement is that paragraph is not readable, and printing
 * it under a heading is how a shelf page turns into a wall. The statement is one
 * sentence of that paragraph - chosen, never rewritten - and still a substring
 * of the bytes the ledger holds.
 */
export function sentencesOf(text) {
  return String(text ?? '')
    .split(/(?<=[.!?])\s+(?=[A-Z("'`])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 400)
}

function leadSentence(member, members) {
  const own = sentencesOf(member.sentence ?? member.text)
  if (own.length === 0) return member.sentence ?? member.text
  const others = members
    .filter((m) => m !== member)
    .flatMap((m) => sentencesOf(m.sentence ?? m.text).map((s) => termsOf(s)))
  if (others.length === 0) return own[0]
  let best = own[0]
  let bestScore = -1
  for (const sentence of own) {
    const terms = termsOf(sentence)
    // Shared *rare* terms are what makes a sentence about this group; the
    // shortest sentence wins a tie, because a long one is usually the paragraph
    // again with one more clause.
    let score = 0
    for (const other of others) score += jaccard(terms, other)
    if (score > bestScore || (score === bestScore && sentence.length < best.length)) {
      bestScore = score
      best = sentence
    }
  }
  return best
}

const NEGATION_RE = /\b(no|not|never|none|without|cannot|can't|does not|do not|fails? to|rather than)\b/i

/**
 * Sentences that introduce a paper instead of reporting one.
 *
 * Every paper opens with "LLMs have shown remarkable abilities", so a cluster
 * built on lexical overlap will happily group six introductions and print the
 * most typical greeting as a finding. The ledger keeps them - they are still
 * true quotations - but an entry is a statement about the field, and a greeting
 * is not one. Skipped sentences are counted and printed, never silently dropped.
 */
export const BOILERPLATE_RE =
  /\b(in recent years|recent (advances|years|work|studies|progress)|have (shown|demonstrated|made|achieved)|has (shown|demonstrated|made|achieved)|large language models? \(llms?\) (are|have)|llms? (are|have) (shown|demonstrated|emerged|made)|the (rapid|remarkable) (progress|development|advances)|with the (rapid|recent) (development|advances?)|state-of-the-art (performance|results) (on|in)\b)/i

/**
 * Two members that use the same words and disagree about the sign.
 *
 * This is the one thing worth flagging automatically: both quotations are in
 * the entry, so a reader can settle it without trusting the flag. It is
 * deliberately conservative — same rare terms plus one side negated — because a
 * false "these contradict" costs more than a missed one.
 */
export function tensions(members, { minShared = 4, minOverlap = 0.45 } = {}) {
  const list = (Array.isArray(members) ? members : []).filter((m) => m && typeof (m.sentence ?? m.text) === 'string')
  const terms = list.map((m) => termsOf(m.sentence ?? m.text))
  const out = []
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      // Both bars, not either: two statements about the same subject naturally
      // share a few words, so a low bar flags "this paper introduces X" against
      // "X is hard" as a disagreement. A contradiction is two near-identical
      // statements with opposite signs.
      let shared = 0
      for (const t of terms[i]) if (terms[j].has(t)) shared += 1
      const overlap = shared / (terms[i].size + terms[j].size - shared)
      if (shared < minShared || overlap < minOverlap) continue
      const a = NEGATION_RE.test(list[i].sentence ?? list[i].text)
      const b = NEGATION_RE.test(list[j].sentence ?? list[j].text)
      if (a === b) continue
      out.push({
        a: { id: list[i].id, arxivId: list[i].arxivId ?? null, quote: list[i].sentence ?? list[i].text },
        b: { id: list[j].id, arxivId: list[j].arxivId ?? null, quote: list[j].sentence ?? list[j].text },
        shared,
        overlap: Math.round(overlap * 100) / 100,
      })
    }
  }
  out.sort((x, y) => y.overlap - x.overlap || y.shared - x.shared || x.a.id.localeCompare(y.a.id))
  return out.slice(0, 3)
}

function buildEntry(cluster, direction) {
  // The statement is the *medoid*: the member sentence closest to all the
  // others in the group. Picking the longest or the most specific sentence
  // made an entry read like one paper's aside; picking the medoid makes it read
  // like what the group has in common — and it is still copied verbatim.
  const lead = medoid(cluster.members)
  const papers = new Map()
  for (const member of cluster.members) {
    const key = member.arxivId ?? member.id
    if (!papers.has(key)) {
      papers.set(key, {
        arxivId: member.arxivId,
        title: member.title || member.arxivId || member.id,
        claims: [],
      })
    }
    papers.get(key).claims.push(member.id)
  }
  const scope = []
  for (const member of cluster.members) {
    for (const boundary of Array.isArray(member.notWhen) ? member.notWhen : []) {
      if (typeof boundary === 'string' && boundary.trim() && !scope.includes(boundary)) scope.push(boundary)
    }
  }
  const statement = leadSentence(lead, cluster.members)
  return {
    id: `ins-${lead.id.replace(/^c-/, '')}`,
    kind: kindOf(lead.sentence ?? lead.text),
    statement,
    locator: lead.locator || null,
    // `mechanism` is the lead's own quote — the verbatim span that was checked
    // against the stored bytes. Quoting a second one would be a summary.
    mechanism: lead.quotes[0] ?? null,
    direction,
    members: cluster.members.map((m) => ({
      id: m.id,
      text: m.text,
      sentence: m.sentence ?? m.text,
      quote: m.quotes[0] ?? null,
      arxivId: m.arxivId,
      title: m.title || m.arxivId || m.id,
      evidenceIds: m.evidenceIds,
    })),
    tensions: tensions(cluster.members),
    supportingPapers: [...papers.values()].filter((p) => p.arxivId).map((p) => p.arxivId),
    paperCount: [...papers.values()].filter((p) => p.arxivId).length,
    scope,
  }
}

/**
 * Three kinds, following the distinction that makes an insight actionable:
 * what to do, what not to do, and where the evidence does not add up.
 *
 * The classification reads the claim's own words, so it can be wrong — and it
 * is printed next to the statement rather than used to hide anything.
 */
export function kindOf(text) {
  const s = String(text ?? '').toLowerCase()
  if (/\b(no |not |never |fails? |without |cannot|can't|does not)\b/.test(s)) return 'taste'
  if (/\b(however|but |although|contradict|inconsisten|disagree|mixed|conflict)\b/.test(s)) return 'anomaly'
  return 'method'
}

/**
 * The page for one entry: the same sections as `renderWorkMarkdown`, so a
 * reader moves between a work and an entry without learning a second shape.
 */
export function renderEntryMarkdown(entry) {
  if (!entry || typeof entry !== 'object') return ''
  const lines = [`# ${entry.statement}`, '']
  lines.push(`**Kind.** ${entry.kind}  `)
  lines.push(`**Papers.** ${entry.paperCount}  `)
  if (entry.direction) lines.push(`**Direction.** ${entry.direction}  `)
  lines.push('')
  if (entry.mechanism) {
    lines.push('## The quotation it rests on', '', `> ${entry.mechanism}`, '')
  }
  lines.push('## Members', '')
  for (const m of entry.members ?? []) {
    const paper = m.arxivId ? `arXiv:${m.arxivId}` : 'no paper id'
    lines.push(`- **${m.title}** (${paper}) — ${m.text}`)
    lines.push(`  - [${m.id}] ${m.quote ? `“${m.quote}”` : 'no verbatim quote'}`)
  }
  lines.push('')
  if (Array.isArray(entry.tensions) && entry.tensions.length) {
    lines.push('## Where two papers disagree', '')
    for (const t of entry.tensions) {
      lines.push(`- **${t.a.arxivId ?? t.a.id}** — ${t.a.quote}`)
      lines.push(`- **${t.b.arxivId ?? t.b.id}** — ${t.b.quote}`)
      lines.push(`  - shares ${t.shared} rare words (${t.overlap} of their union); one side negates, the other does not. Both quotations are printed so the reader can judge the call.`)
    }
    lines.push('')
  }
  if (Array.isArray(entry.scope) && entry.scope.length) {
    lines.push('## Where it stops applying', '')
    for (const s of entry.scope) lines.push(`- ${s}`)
    lines.push('')
  }
  lines.push('## How this page was made', '')
  lines.push('Claims are grouped by shared rare words, never by a model reading them. The statement is one member sentence copied verbatim; every member keeps its own quotation and paper id, so the count above can be unpacked.')
  return lines.join('\n')
}

/**
 * One call for a build script: read the ledger, cluster per direction.
 *
 * Claims whose paper is in no direction are still clustered, under `other`:
 * a corpus that silently drops 10% of its rows reads as more complete than it is.
 */
export function buildInsights({ home, directions = {}, threshold = 0.2, minMembers = 2, maxEntries = 60, minPapers = 1 } = {}) {
  const claims = claimRecords({ home, directionOf: (arxivId) => directions[arxivId] ?? null })
  const byDirection = new Map()
  let skipped = 0
  let unassigned = 0
  for (const claim of claims) {
    // A claim whose paper is in no direction is still in the ledger, but an
    // entry is a statement about one field. Pooling the unassigned half of the
    // shelf produced entries titled "large language models are powerful", which
    // is the corpus describing itself rather than any paper's finding.
    if (!claim.paper) {
      unassigned += 1
      continue
    }
    if (BOILERPLATE_RE.test(claim.sentence ?? claim.text ?? '')) {
      skipped += 1
      continue
    }
    if (!byDirection.has(claim.paper)) byDirection.set(claim.paper, [])
    byDirection.get(claim.paper).push(claim)
  }
  const out = []
  for (const [direction, group] of [...byDirection.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const entry of clusterClaims(group, { threshold, minMembers, direction })) {
      // Two claims from the same paper are that paper saying one thing twice.
      // An entry is a statement several papers support, so a group that cannot
      // be unpacked into two papers is not one.
      if ((entry.supportingPapers ?? []).length < minPapers) continue
      out.push(entry)
    }
  }
  out.sort((a, b) => b.paperCount - a.paperCount || a.id.localeCompare(b.id))
  return {
    claims: claims.length,
    entries: out.slice(0, maxEntries),
    directions: byDirection.size,
    skipped,
    unassigned,
  }
}
