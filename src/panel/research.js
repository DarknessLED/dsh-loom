/**
 * The library's door: a read-only route over the structured research shelf.
 *
 * `src/research/workrecord.js` builds one record per work and `workview.js`
 * renders two views of it, but nothing in the product imported either — the
 * only importers were the build script and specs. A shelf nobody can open is
 * not a shelf, so this module serves it: one prefix path, three answers.
 *
 *   GET /dsh-loom/research                the index: one row per direction
 *   GET /dsh-loom/research/<slug>         one direction: clusters and rows
 *   GET /dsh-loom/research/<slug>/<id>    one work: the record, the page, the reading
 *
 * Design rules, each one forced by a way a shelf lies:
 *
 *   * `summaries` counts entries that carry prose. Nine of the ten libraries
 *     have no hand-written reading yet; an index that printed "12" because the
 *     file exists would claim work nobody did.
 *   * A direction without a library file is not in the index. Listing it as an
 *     empty shelf claims coverage the repository does not have.
 *   * A missing `research/out` directory is an empty index with status 200,
 *     because "not built yet" is the first state a reader meets, not an error.
 *   * Classification is recomputed from the direction's own cluster keywords;
 *     the survey's `byCluster` is a serialised Map and comes back empty, so
 *     trusting it would put every work in one bucket.
 *   * The page a person reads is produced by `renderWorkMarkdown` — the same
 *     function that writes the Markdown file — so the panel cannot drift from
 *     the file it claims to show.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { renderWorkMarkdown } from '../research/workview.js'
import { expandMember } from '../research/excerpt.js'
import { homedir } from 'node:os'
import fs from 'node:fs'
import { localLibrary, searchLocal } from '../research/local-index.js'
import { renderEntryMarkdown } from '../research/insights.js'
import {
  renderDirectionPage,
  renderEntryPage,
  renderIdeaCardPage,
  renderTechPage,
  renderIndexPage,
  renderInsightsPage,
  renderSearchPage,
  renderWorkPage,
} from './shelf-page.js'

/** The one path this route owns; everything below it is the same shelf. */
export const RESEARCH_PATH = '/dsh-loom/research'

/** The plugin's own directory: `research/out` and `directions` are beside it. */
const HERE = dirname(fileURLToPath(import.meta.url))

function rootOf(options) {
  return resolve(options?.root ?? process.env.LOOM_RESEARCH_ROOT ?? join(HERE, '..', '..'))
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function listLibraries(root) {
  const out = join(root, 'research', 'out')
  if (!existsSync(out)) return []
  try {
    return readdirSync(out)
      .filter((name) => /^work-[^.]+\.json$/.test(name))
      .map((name) => ({ slug: name.slice(5, -5), file: join(out, name) }))
      .sort((a, b) => a.slug.localeCompare(b.slug))
  } catch {
    return []
  }
}

function directionOf(root, slug) {
  return readJson(join(root, 'directions', `${slug}.json`))
}

function readingsOf(root, slug) {
  const file = join(root, 'directions', `${slug}.works.reading.json`)
  const parsed = readJson(file)
  if (!parsed || typeof parsed !== 'object') return {}
  const { _by: by, ...entries } = parsed
  const out = {}
  for (const [id, reading] of Object.entries(entries)) {
    if (!reading || typeof reading !== 'object') continue
    // A reading file may sign itself once at the top; every entry inherits the
    // signature, because a page that credits "a person" for an agent's reading
    // is the same failure as a page with no reading at all.
    out[id] = reading.by ? reading : by ? { ...reading, by } : reading
  }
  return out
}

/**
 * How many readings carry prose. A links-only entry is not a summary.
 *
 * `ids` narrows the count to the works the library actually has. A reading file
 * outlives the survey that produced it: r2's named fourteen works, the library
 * holds eleven, and an un-narrowed count printed `14/11` -- a summary count
 * larger than the shelf it summarises, which is the same lie as counting a
 * missing file as full.
 */
export function readingCount(readings, ids = null) {
  if (!readings || typeof readings !== 'object') return 0
  const only = ids ? new Set(ids) : null
  let count = 0
  for (const [id, reading] of Object.entries(readings)) {
    if (id === '_by') continue
    if (only && !only.has(id)) continue
    if (typeof reading?.summary === 'string' && reading.summary.trim()) count += 1
  }
  return count
}

/**
 * Which of the direction's sub-questions one work answers.
 *
 * The published `cls.byCluster` is a serialised Map and reads back as `{}`, so
 * this is recomputed from the keywords the direction file declares. Ties go to
 * the earlier declaration, which keeps one corpus classifying the same way on
 * every rebuild; a work no keyword reaches is `unclustered`, printed rather than
 * dropped.
 */
/**
 * The works that are instruments rather than arguments.
 *
 * A direction's clusters name the questions the field argues about. A technical
 * report, a benchmark, a dataset and a survey are none of those: they are the
 * thing everyone measures on, and every direction cites the same handful. Left
 * out, "unclustered" grew to a third of the library and meant two different
 * things -- "this paper is apparatus" and "our keywords missed it" -- so they
 * are separated here, and the panel prints them under their own heading.
 */
const APPARATUS_RE =
  /technical report|herd of models|tech report|system card|model card|\bbench\b|[\s:]benchmark|benchmarking|benchmark for|a benchmark|evaluation suite|evaluation framework|leaderboard|\bsurvey\b|\bdataset\b|corpus of|toolkit|\bplayground\b|leaderboards/i

export function clusterWork(work, clusters) {
  const label = classifyWork(work, clusters)
  if (label !== 'unclustered') return label
  return APPARATUS_RE.test(String(work?.title ?? '')) ? APPARATUS_LABEL : 'unclustered'
}

/** The label apparatus works are filed under; not a cluster in the direction file. */
export const APPARATUS_LABEL = 'apparatus (reports, benchmarks, surveys)'

export function classifyWork(work, clusters) {
  const text = `${work?.title ?? ''} ${work?.abstract ?? ''}`.toLowerCase()
  if (!text.trim() || !clusters || typeof clusters !== 'object') return 'unclustered'
  let best = null
  let bestHits = 0
  for (const [label, keywords] of Object.entries(clusters)) {
    const list = Array.isArray(keywords) ? keywords : []
    let hits = 0
    for (const keyword of list) {
      const needle = String(keyword ?? '').toLowerCase().trim()
      if (needle && text.includes(needle)) hits += 1
    }
    // Strictly greater: the first label that reaches the top count wins.
    if (hits > bestHits) {
      best = label
      bestHits = hits
    }
  }
  return bestHits > 0 && best ? best : 'unclustered'
}

function citedByCounts(edges) {
  const counts = new Map()
  for (const edge of Array.isArray(edges) ? edges : []) {
    const to = edge?.to
    if (typeof to !== 'string') continue
    counts.set(to, (counts.get(to) ?? 0) + 1)
  }
  return counts
}

/**
 * The index: one row per direction that actually has a library.
 *
 * Only the header fields of each library are read, so the index stays cheap
 * even when every record is a few hundred kilobytes.
 */
export function loadIndex(options = {}) {
  const root = rootOf(options)
  const directions = []
  let works = 0
  let figures = 0
  let missing = 0
  for (const { slug, file } of listLibraries(root)) {
    const lib = readJson(file)
    if (!lib) continue
    const rows = Array.isArray(lib.works) ? lib.works : []
    const figureCount = rows.filter((work) => work?.pipeline?.figure?.url).length
    const direction = directionOf(root, slug)
    const summaries = readingCount(readingsOf(root, slug), rows.map((work) => work?.id).filter(Boolean))
    directions.push({
      slug,
      name: typeof direction?.name === 'string' && direction.name.trim() ? direction.name.trim() : slug,
      works: rows.length,
      figures: figureCount,
      missing: Array.isArray(lib.missing) ? lib.missing.length : 0,
      edges: Array.isArray(lib.edges) ? lib.edges.length : 0,
      summaries,
      built: typeof lib.built === 'string' ? lib.built : null,
    })
    works += rows.length
    figures += figureCount
    missing += Array.isArray(lib.missing) ? lib.missing.length : 0
  }
  return {
    directions,
    total: { directions: directions.length, works, figures, missing },
  }
}

/**
 * One direction: its clusters and one row per work.
 *
 * Returns null when the library file does not exist, so the route can answer
 * 404 instead of an empty shelf that looks like a built-but-empty direction.
 */
export function loadDirection(options = {}) {
  const root = rootOf(options)
  const slug = String(options.slug ?? '')
  if (!slug) return null
  const found = listLibraries(root).find((entry) => entry.slug === slug)
  if (!found) return null
  const lib = readJson(found.file)
  if (!lib) return null
  const direction = directionOf(root, slug)
  const clusters = direction?.clusters && typeof direction.clusters === 'object' ? direction.clusters : {}
  const readings = readingsOf(root, slug)
  const cited = citedByCounts(lib.edges)
  const counts = new Map()
  const works = (Array.isArray(lib.works) ? lib.works : []).map((work) => {
    const cluster = clusterWork(work, clusters)
    counts.set(cluster, (counts.get(cluster) ?? 0) + 1)
    return {
      id: work?.id ?? '',
      title: typeof work?.title === 'string' ? work.title : '',
      year: Number.isFinite(work?.year) ? work.year : null,
      mechanisms: Array.isArray(work?.mechanisms) ? work.mechanisms.length : 0,
      hasFigure: Boolean(work?.pipeline?.figure?.url),
      figure: work?.pipeline?.figure?.url ?? null,
      citedBy: cited.get(work?.id) ?? 0,
      hasSummary: Boolean(readings[work?.id]?.summary?.trim?.()),
      cluster,
    }
  })
  // Declaration order for the clusters the direction names, then the leftover
  // bucket, so the list groups the way the direction was written.
  const ordered = []
  for (const label of Object.keys(clusters)) {
    if (counts.get(label)) ordered.push({ label, count: counts.get(label) })
  }
  // Apparatus next: it is the same in every direction, so it reads as a shelf of
  // instruments rather than as another research question.
  if (counts.get(APPARATUS_LABEL)) ordered.push({ label: APPARATUS_LABEL, count: counts.get(APPARATUS_LABEL) })
  if (counts.get('unclustered')) ordered.push({ label: 'unclustered', count: counts.get('unclustered') })
  return {
    slug,
    name: typeof direction?.name === 'string' && direction.name.trim() ? direction.name.trim() : slug,
    built: typeof lib.built === 'string' ? lib.built : null,
    clusters: ordered,
    works,
    insights: loadInsights(root, { slug }),
  }
}

/** One work: the record, the reading, and the page a person reads. */
export function loadWork(options = {}) {
  const root = rootOf(options)
  const slug = String(options.slug ?? '')
  const id = String(options.id ?? '')
  if (!slug || !id) return null
  const found = listLibraries(root).find((entry) => entry.slug === slug)
  if (!found) return null
  const lib = readJson(found.file)
  const record = (Array.isArray(lib?.works) ? lib.works : []).find((work) => work?.id === id)
  if (!record) return null
  const reading = readingsOf(root, slug)[id] ?? null
  const similar = Array.isArray(record.similar) ? record.similar : []
  return {
    slug,
    id,
    record,
    reading,
    similar,
    // The person's view is the same function that writes the Markdown file, so
    // the panel and the file cannot disagree about what the page says.
    markdown: renderWorkMarkdown(record, { similar, reading, insights: loadInsights(root, { workId: id }) }),
    insights: loadInsights(root, { workId: id }),
  }
}

/** The clustered entries, filtered to the ones a direction or a work appears in. */
/**
 * The Chinese gloss for an entry, when someone wrote one.
 *
 * A statement is copied from a paper and must stay in its own language; the gloss
 * is the reader's language and lives beside it, never in place of it. Missing
 * glosses stay missing — machine-translating at render time would produce a
 * different sentence every refresh, which is worse than English.
 */
export function loadGlosses(root) {
  const parsed = readJson(join(root, 'research', 'out', 'insights', 'gloss.json'))
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

export function loadInsights(root, { slug = null, workId = null } = {}) {
  const parsed = readJson(join(root, 'research', 'out', 'insights.json'))
  const all = Array.isArray(parsed?.entries) ? parsed.entries : []
  const rows = all.filter((entry) => {
    if (slug && entry?.direction !== slug) return false
    if (workId && !(entry?.members ?? []).some((m) => m?.id && m.arxivId === workId)) return false
    return true
  })
  const glosses = loadGlosses(root)
  return rows.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    statement: entry.statement,
    gloss: typeof glosses[entry.id] === 'string' ? glosses[entry.id] : null,
    direction: entry.direction ?? null,
    paperCount: entry.paperCount,
    members: (entry.members ?? []).length,
    tensions: (entry.tensions ?? []).length,
  }))
}

/**
 * How each entry was derived, and what the corpus leaves out.
 *
 * Computed offline by `scripts/research-derive.mjs` so the request path stays a
 * file read; the numbers in it are the ones the clustering actually used.
 */
export function loadDerivation(root) {
  const parsed = readJson(join(root, 'research', 'out', 'insights', 'derivation.json'))
  if (!parsed || typeof parsed !== 'object') return { entries: {}, corpus: null }
  return { entries: parsed.entries ?? {}, corpus: parsed.corpus ?? null }
}

/**
 * Chinese translations written beside the quotations, never over them.
 *
 * `by` is kept so the page can say who wrote the translation: a sentence in a
 * person's words and a sentence in a model's words must not look the same.
 */
/**
 * The evidence hashes, read once per process.
 *
 * A claim stores the hash of the snapshot it was taken from; the snapshot is where the
 * rest of the sentence still lives. Reading the index on every page load would be a
 * disk hit per request for a file that never changes.
 */
let evidenceIndexCache = null
function evidenceIndex() {
  if (evidenceIndexCache) return evidenceIndexCache
  const file = join(homedir(), '.dsh', 'loom', 'research', 'ledger', 'index.jsonl')
  const map = new Map()
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const record = JSON.parse(line)
        if (record?.id && record?.hash) map.set(record.id, record.hash)
      } catch {}
    }
  } catch {}
  evidenceIndexCache = map
  return map
}

/**
 * How each entry's idea took shape, as written by `scripts/research-form.mjs`.
 *
 * Six fields in the order a person would ask them: what was assumed, what the literature
 * already had, what that changed the assumption into, what holds the pieces together,
 * where it is weakest, and what would test it.
 */
export function loadFormation(root) {
  const parsed = readJson(join(root, 'research', 'out', 'insights', 'formation.json'))
  if (!parsed || typeof parsed !== 'object') return { by: null, at: null, entries: {} }
  return { by: typeof parsed.by === 'string' ? parsed.by : null, at: parsed.at ?? null, entries: parsed.entries ?? {} }
}

export function loadQuotes(root) {
  const parsed = readJson(join(root, 'research', 'out', 'insights', 'quotes.zh.json'))
  const quotes = parsed && typeof parsed.quotes === 'object' && parsed.quotes ? parsed.quotes : {}
  return { by: typeof parsed?.by === 'string' ? parsed.by : null, at: parsed?.at ?? null, quotes }
}

/** One entry page, as Markdown, so a reader lands on something they can cite. */
/** Blueprint runs, keyed "<entryId>#<testIndex>" by scripts/research-blueprint.mjs. */
export function loadRuns(root) {
  return readJson(join(root, 'research', 'out', 'insights', 'runs.json'))?.runs ?? {}
}

export function loadEntry(root, id) {
  const parsed = readJson(join(root, 'research', 'out', 'insights.json'))
  const entry = (Array.isArray(parsed?.entries) ? parsed.entries : []).find((e) => e?.id === id)
  if (!entry) return null
  // The page reads the entry itself, not only its markdown: a card needs the
  // statement, the papers and the quotations, and re-parsing its own markdown to
  // get them is how a page drifts from the JSON it claims to show.
  const glosses = loadGlosses(root)
  const gloss = glosses[id]
  // The novelty table names other entries. Showing their English statements to a
  // reader who asked for Chinese is how the page looked untranslated; where a
  // gloss exists it is used, and where it does not the English is clipped short.
  const neighborGlosses = {}
  const derivation = loadDerivation(root)
  const quotes = loadQuotes(root)
  const formation = loadFormation(root)
  const hashes = evidenceIndex()
  const members = (entry.members ?? []).map((member) => {
    // The stored sentence is capped; the snapshot it came from is not. Widening it here
    // keeps the quote and the hash untouched and only shows the reader the rest of the
    // sentence the author actually wrote.
    const widened = expandMember(member, { home: join(homedir(), '.dsh', 'loom'), evidenceHashes: hashes })
    return { ...widened, zh: quotes.quotes[widened.id] ?? null }
  })
  for (const row of formation.entries?.[id]?.novelty?.nearest ?? []) {
    if (typeof glosses[row.id] === 'string') neighborGlosses[row.id] = glosses[row.id]
  }
  return {
    ...entry,
    members,
    id,
    direction: entry.direction ?? null,
    gloss: typeof gloss === 'string' ? gloss : null,
    derivation: derivation.entries?.[id] ?? null,
    neighborGlosses,
    formation: formation.entries?.[id] ?? null,
    runs: Object.fromEntries(
      Object.entries(loadRuns(root))
        .filter(([key]) => key.startsWith(`${id}#`))
        .map(([key, value]) => [Number(key.split('#')[1]), value]),
    ),
    formationBy: formation.by,
    corpus: derivation.corpus ?? null,
    quoteCredit: quotes.by,
    markdown: renderEntryMarkdown(entry),
  }
}

/**
 * Search across every direction by the same IDF ranking the loop uses.
 *
 * The panel had no search at all: a reader who had a question in words had to
 * guess which of ten directions contained the answer. This is the same
 * `searchLocal` the reading leg calls, so a query typed here and a query the
 * loop asks rank the corpus the same way.
 */
export function searchShelf(root, query, { maxResults = 20 } = {}) {
  const q = String(query ?? '').trim()
  if (!q) return { query: q, results: [] }
  const library = localLibrary(root)
  const hits = searchLocal(library, q, { maxResults })
  const byId = new Map(library.map((w) => [`${w.slug}/${w.id}`, w]))
  return {
    query: q,
    results: hits.map((hit) => {
      const handle = String(hit.url ?? '').replace(/^work:/, '')
      const work = byId.get(handle)
      return {
        slug: work?.slug ?? handle.split('/')[0] ?? '',
        id: work?.id ?? handle.split('/')[1] ?? '',
        title: hit.title,
        year: hit.year ?? null,
        snippet: hit.snippet,
        score: hit.score,
      }
    }),
  }
}

// --- the route -----------------------------------------------------------

function wantsHtml(req) {
  const accept = String(req?.headers?.accept ?? '')
  // A browser sends `text/html`; a script asks for JSON or says nothing. The
  // same path answering both is what keeps the route's contract and the page a
  // person uses from drifting apart.
  return /text\/html/i.test(accept)
}

function html(status, markup) {
  return {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: markup,
  }
}

function reply(status, body, headers = {}) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: JSON.stringify(body),
  }
}

function requestPath(req) {
  const raw = typeof req?.url === 'string' ? req.url : ''
  const cut = raw.indexOf('?')
  const path = cut === -1 ? raw : raw.slice(0, cut)
  // A bare trailing slash means the same shelf, not an unknown path.
  return path.replace(/\/+$/, '') || RESEARCH_PATH
}

/** Split `/dsh-loom/research/a/b` into `['a','b']`, or null when off-route. */
function queryOf(req) {
  const raw = typeof req?.url === 'string' ? req.url : ''
  const at = raw.indexOf('?')
  if (at < 0) return ''
  try {
    return new URLSearchParams(raw.slice(at + 1)).get('q')?.trim() ?? ''
  } catch {
    return ''
  }
}

function segments(path) {
  if (path !== RESEARCH_PATH && !path.startsWith(`${RESEARCH_PATH}/`)) return null
  const rest = path.slice(RESEARCH_PATH.length).replace(/^\/+/, '')
  if (!rest) return []
  return rest
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part)
      } catch {
        return part
      }
    })
}

/**
 * Decide the response to one request without writing to it.
 *
 * `routeState`'s shape: a non-GET method is refused before any read, an unknown
 * path is a 404, and a directory that was never built is an empty index rather
 * than an error — the reader's first sight of this shelf is "nothing here yet".
 */
export function routeResearch(options, req) {
  if (String(req?.method ?? '').toUpperCase() !== 'GET') {
    return reply(405, { error: 'method not allowed' }, { allow: 'GET' })
  }
  const parts = segments(requestPath(req))
  if (!parts) return reply(404, { error: 'not found' })
  if (parts.length === 0) {
    const query = queryOf(req)
    if (query) {
      const found = searchShelf(rootOf(options), query)
      return wantsHtml(req) ? html(200, renderSearchPage(found)) : reply(200, found)
    }
    const index = loadIndex(options)
    return wantsHtml(req) ? html(200, renderIndexPage(index, loadInsights(rootOf(options)))) : reply(200, index)
  }
  if (parts.length === 1) {
    // `insights` is the shelf's own index; a direction whose slug happened to
    // be spelled that way would lose, which is the cheaper mistake.
    if (parts[0] === 'insights') {
      const entries = loadInsights(rootOf(options))
      return wantsHtml(req) ? html(200, renderInsightsPage(entries)) : reply(200, { entries })
    }
    const direction = loadDirection({ ...options, slug: parts[0] })
    if (!direction) return reply(404, { error: 'not found' })
    return wantsHtml(req) ? html(200, renderDirectionPage(direction)) : reply(200, direction)
  }
  if (parts.length === 3 && parts[0] === 'insights') {
    const entry = loadEntry(rootOf(options), parts[1])
    if (!entry) return reply(404, { error: 'not found' })
    if (parts[2] === 'card' || parts[2] === 'tech') {
      const view = parts[2] === 'card' ? renderIdeaCardPage(entry) : renderTechPage(entry)
      return wantsHtml(req) ? html(200, view) : reply(200, entry)
    }
    return reply(404, { error: 'not found' })
  }
  if (parts.length === 2) {
    // `insights/<id>` is an entry page, not a direction with a work.
    if (parts[0] === 'insights') {
      const entry = loadEntry(rootOf(options), parts[1])
      if (!entry) return reply(404, { error: 'not found' })
      return wantsHtml(req) ? html(200, renderEntryPage(entry)) : reply(200, entry)
    }
    const work = loadWork({ ...options, slug: parts[0], id: parts[1] })
    if (!work) return reply(404, { error: 'not found' })
    return wantsHtml(req) ? html(200, renderWorkPage({ ...work, slug: parts[0] })) : reply(200, work)
  }
  return reply(404, { error: 'not found' })
}

function sendDecision(res, decision) {
  if (res && typeof res.writeHead === 'function') {
    res.writeHead(decision.status, decision.headers)
    if (typeof res.end === 'function') res.end(decision.body)
  }
  return decision
}

/**
 * The registered route.
 *
 * `kind: 'prefix'` is what makes one path serve three answers: the host matches
 * `/dsh-loom/research` and everything under it, and this handler splits the rest.
 */
export function researchRoute(options = {}) {
  return {
    name: 'dsh-loom-research',
    kind: 'prefix',
    path: RESEARCH_PATH,
    handler: async (req, res) => sendDecision(res, routeResearch(options, req)),
  }
}
