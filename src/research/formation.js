// How an idea formed, in the five movements InsightPro actually uses.
//
// Their idea pages are not a summary plus a defence: they walk问题 → 洞察 → 新颖性检查 → 创意卡片 →
// 研究蓝图. Each movement has its own material: a concrete scene and a question; borrowed insights
// that name where they came from; a comparison with the closest prior work; a recipe of steps; and
// a plan with success, failure and tests.
//
// Two of the five are computed here rather than written by a model:
//   · the novelty check, because "what is closest to this" is a similarity question with numbers;
//   · the trace from an insight to its paper, because a borrowed idea that cannot name its source is
//     folklore.
// The other three are written, but every claim they make has to cite a ledger id this entry owns.

import { clusterClaims } from './insights.js'

export const FORMATION_FIELDS = [
  'summary',
  'scene',
  'question',
  'connection',
  'initial',
  'discovery',
  'revision',
  'claim',
  'critique',
  'success',
  'failure',
]
export const FORMATION_LISTS = ['terms', 'insights', 'recipe', 'tests', 'outputs']

// Lengths measured from the 36 cards in InsightPro's public catalog: their question runs ~290
// English characters, each insight ~250, failure ~380. Chinese carries the same content in fewer
// characters, so these are the equivalents, and they are floors rather than targets -- the point
// is that a one-sentence field is a summary wearing the label of an argument.
export const FIELD_MIN = {
  summary: 30,
  scene: 60,
  question: 25,
  connection: 60,
  initial: 25,
  discovery: 100,
  revision: 50,
  claim: 60,
  critique: 40,
  success: 60,
  failure: 80,
}

export const STAGES = [
  { key: 'problem', label: '问题', note: '先看具体情境，再看它到底在问什么' },
  { key: 'insight', label: '洞察', note: '从别的领域借来的判断，每一条都能追到来源论文' },
  { key: 'novelty', label: '新颖性检查', note: '和最近的前人工作比，多出来的是什么' },
  { key: 'card', label: '创意卡片', note: '把修改后的主张变成可以照着做的步骤' },
  { key: 'plan', label: '研究蓝图', note: '把卡片展开成计划：成功、失败、先测什么' },
]

// arXiv ids carry their submission month: 2310.06770 was submitted in October 2023. The work
// records have the real year where they have one; this is the fallback, and it is a fact about the
// identifier rather than a guess about the paper.
export function yearOfArxiv(id) {
  const match = /^(\d{2})(\d{2})\./.exec(String(id || ''))
  if (!match) return null
  const yy = Number(match[1])
  return yy < 50 ? 2000 + yy : 1900 + yy
}

export function yearsFromWorks(root, { readFile, listDir } = {}) {
  const years = new Map()
  const files = listDir(root).filter((name) => name.startsWith('work-') && name.endsWith('.json'))
  for (const name of files) {
    let parsed = null
    try {
      parsed = JSON.parse(readFile(root, name))
    } catch {
      continue
    }
    for (const record of parsed.works || []) {
      if (record.id && Number.isFinite(record.year)) years.set(String(record.id), record.year)
    }
  }
  return years
}

export function factPack(entry, { years = new Map(), limit = 12 } = {}) {
  const members = entry.members.map((member) => {
    const year = years.get(String(member.arxivId)) ?? yearOfArxiv(member.arxivId)
    return { ...member, year }
  })
  // Chronological, because a formation is a story about time: what was assumed, then what arrived.
  // Undated members go last rather than being silently dropped.
  const sorted = [...members].sort((a, b) => {
    if (a.year == null && b.year == null) return a.id < b.id ? -1 : 1
    if (a.year == null) return 1
    if (b.year == null) return -1
    return a.year - b.year || (a.id < b.id ? -1 : 1)
  })
  return {
    id: entry.id,
    statement: entry.statement,
    kind: entry.kind,
    direction: entry.direction,
    years: [...new Set(sorted.map((m) => m.year).filter(Boolean))].sort(),
    members: sorted.slice(0, limit),
    dropped: Math.max(0, sorted.length - limit),
  }
}

/**
 * The novelty check, computed rather than asserted.
 *
 * "What is the closest prior work" is the question the whole entry stands on, and it is a
 * similarity question: other entries on the same shelf, and single claims in the ledger that are
 * not part of this entry. Both are returned with the words they share and the words only this
 * entry has, so a reader can see why it is closest instead of taking the adjective on trust.
 */
export function noveltyCheck(entry, { entries = [], claims = [], limit = 3 } = {}) {
  const here = termsOfEntry(entry)
  const rows = []
  for (const other of entries) {
    if (!other?.id || other.id === entry.id) continue
    const there = termsOfEntry(other)
    const shared = [...here].filter((word) => there.has(word))
    const onlyHere = [...here].filter((word) => !there.has(word))
    const union = new Set([...here, ...there]).size
    rows.push({
      id: other.id,
      statement: other.statement,
      shared,
      onlyHere: onlyHere.slice(0, 8),
      overlap: union ? shared.length / union : 0,
      papers: other.paperCount ?? (other.members || []).length,
    })
  }
  rows.sort((a, b) => b.overlap - a.overlap || (a.id < b.id ? -1 : 1))

  const owned = new Set((entry.members || []).map((m) => m.id))
  const foreign = []
  for (const claim of claims) {
    if (!claim?.id || owned.has(claim.id)) continue
    const there = termsOfEntry({ members: [{ text: claim.sentence ?? claim.text ?? '' }] })
    const shared = [...here].filter((word) => there.has(word))
    if (shared.length < 2) continue
    foreign.push({ id: claim.id, arxivId: claim.arxivId ?? null, sentence: claim.sentence ?? claim.text, shared, overlap: shared.length / Math.max(1, here.size) })
  }
  foreign.sort((a, b) => b.overlap - a.overlap || (a.id < b.id ? -1 : 1))
  return {
    nearest: rows.slice(0, limit),
    closestClaims: foreign.slice(0, limit),
    sharedWithNearest: rows[0]?.shared ?? [],
    onlyHere: rows[0]?.onlyHere ?? [],
  }
}

function termsOfEntry(entry) {
  const text = [
    entry.statement,
    ...(entry.members || []).map((member) => member.sentence ?? member.text ?? ''),
  ].join(' ')
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 4)
      .filter((word) => !STOP.has(word)),
  )
}

const STOP = new Set(
  'that this with from they their them there these those which while where when what have been does were will would could should about into than then also more most such some only over under between within using used uses use can may might must not are was its our your his her the and for but you all any each other same very much many'.split(
    /\s+/,
  ),
)

export function renderFormationPrompt(packs) {
  const blocks = packs.map((pack) => {
    const lines = pack.members
      .map((m) => `[${m.id}] ${m.year ?? '年份未知'} · ${m.title || m.arxivId}: ${m.sentence || m.text}`)
      .join('\n')
    return `### 条目 ${pack.id}\n结论：${pack.statement}\n证据（按发表年份排序）：\n${lines}${pack.dropped ? `\n（另有 ${pack.dropped} 条未列出）` : ''}`
  })
  return [
    '你在替一个研究条目写「这个想法是怎么形成的」，按五步写，全部中文。读者要看到推理怎么演化，而不是聚类参数。',
    '',
    '字数是最低要求，不是建议。一个字段只写一句话，读者看不出你想过什么，检查会拒收。',
    '',
    '输出字段（字数按中文字符计）：',
    '- summary：40–70 字，一段话说清这条主张是什么、为什么值得追。',
    '- initial：40–80 字，最初的想法或假设——在读到下面这些证据之前，你会怎么做。',
    '- scene：90–160 字，一个具体情境。谁在什么情况下遇到什么麻烦，要有具体角色、动作和后果，不要抽象。',
    '- question：50–100 字，这个情境逼出的问题，必须是问句，允许用两个分句把张力说清。',
    '- terms：3–4 个术语，每个 ["术语","20–40 字的定义"]。',
    '- insights：2–3 条从别的领域借来的判断，每条 {"title":"10–20 字的小标题","plain":"70–130 字的道理","use":"50–90 字，它在这里怎么改变设计","cite":"[c-…]"}；cite 必须是该条目证据里的编号。',
    '- connection：80–140 字，把这些观察接起来靠的是什么机制或类比。',
    '- discovery：180–300 字，分 3–5 句写「前人已经做了什么」，每句至少带一个 [c-…]；最后一句说明它使 initial 的哪一部分不再成立。',
    '- revision：80–150 字，因此改成什么：研究问题、对象或边界怎么变。',
    '- claim：90–160 字，修正后可被检验的主张，写清「如果……那么……；若……则被推翻」。',
    '- critique：60–120 字，这个想法最可能错在哪：哪个假设最脆、哪种更简单的解释没被排除。',
    '- recipe：3–5 步，每步 ["步骤名","35–70 字，具体做什么"]。',
    '- success：90–150 字，什么结果算成功，要带可比较的量或方向。',
    '- failure：120–200 字，什么结果算失败或削弱主张，写清是哪个环节坏了。',
    '- tests：2–4 条，每条 ["测试名","50–90 字怎么做","40–70 字这条能排除什么"]。',
    '- outputs：4–6 条，每条 10–25 字的具体产出（数据集、指标、对照表、判据）。',
    '',
    '规则（违反会被检查拒绝）：',
    '1. 只能使用上面列出的证据，不得引入未列出的论文、数字或结论。',
    '2. insights 的每一条与 discovery 的每一句都必须带 [c-…]，编号必须来自该条目的证据列表。',
    '3. 年份未知就写「年份未知」，不要推测。',
    '4. 写推理的演化：先有什么假设，读到什么，因此怎么改；不要复述结论。',
    '5. 只输出 JSON：{"entries":{"<条目id>":{…}}}，不要解释、不要 markdown 代码块。',
    '',
    blocks.join('\n\n'),
  ].join('\n')
}

export function parseFormationReply(reply) {
  const text = String(reply || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

function citationsOf(text) {
  return [...String(text || '').matchAll(/\[(c-[a-z0-9]+)\]/g)].map((match) => match[1])
}

// The check that makes the narrative a claim rather than a story: every citation must exist in the
// pack, the borrowed insights must name their source, and the card must be executable steps rather
// than an adjective.
export function checkFormation(reply, packs) {
  const byId = new Map(packs.map((pack) => [pack.id, pack]))
  const parsed = parseFormationReply(reply)
  if (!parsed || typeof parsed !== 'object' || !parsed.entries) {
    return { ok: false, errors: ['the reply is not the JSON that was asked for'], formation: null }
  }
  const formation = {}
  const errors = []
  for (const [id, value] of Object.entries(parsed.entries)) {
    const pack = byId.get(id)
    if (!pack) {
      errors.push(`${id} is not an entry in this batch`)
      continue
    }
    if (!value || typeof value !== 'object') {
      errors.push(`${id} has no fields`)
      continue
    }
    const known = new Set(pack.members.map((m) => m.id))
    const bad = []
    for (const field of FORMATION_FIELDS) {
      const text = typeof value[field] === 'string' ? value[field].trim() : ''
      if (text.length < (FIELD_MIN[field] ?? 8)) bad.push(field)
    }
    const insights = Array.isArray(value.insights) ? value.insights : []
    if (insights.length < 2) bad.push('insights')
    for (const insight of insights) {
      const cite = citationsOf(insight?.cite)[0]
      if (!cite || !known.has(cite)) bad.push('insights.cite')
      if (typeof insight?.title !== 'string' || insight.title.trim().length < 6) bad.push('insights.title')
      if (typeof insight?.plain !== 'string' || insight.plain.trim().length < 50) bad.push('insights.plain')
      if (typeof insight?.use !== 'string' || insight.use.trim().length < 30) bad.push('insights.use')
    }
    const discovery = citationsOf(value.discovery)
    if (discovery.length === 0) bad.push('discovery.cite')
    if (discovery.some((cite) => !known.has(cite))) bad.push('discovery.invented')
    const recipe = Array.isArray(value.recipe) ? value.recipe : []
    if (recipe.length < 3 || recipe.some((step) => !Array.isArray(step) || step.length < 2 || String(step[1] || '').trim().length < 20)) bad.push('recipe')
    const tests = Array.isArray(value.tests) ? value.tests : []
    if (tests.length < 2 || tests.some((row) => !Array.isArray(row) || row.length < 3 || String(row[1] || '').trim().length < 25)) bad.push('tests')
    const outputs = Array.isArray(value.outputs) ? value.outputs.filter((row) => String(row || '').trim()) : []
    if (outputs.length < 4) bad.push('outputs')
    const terms = Array.isArray(value.terms) ? value.terms.filter((row) => Array.isArray(row) && row.length >= 2) : []
    if (terms.length < 2) bad.push('terms')
    if (bad.length) {
      errors.push(`${id} is missing or mis-forms ${[...new Set(bad)].join(', ')}`)
      continue
    }
    formation[id] = {
      summary: value.summary.trim(),
      initial: value.initial.trim(),
      scene: value.scene.trim(),
      question: value.question.trim(),
      connection: value.connection.trim(),
      terms: terms.slice(0, 4).map((row) => [String(row[0]).trim(), String(row[1]).trim()]),
      insights: insights.slice(0, 3).map((insight) => ({
        title: insight.title.trim(),
        plain: insight.plain.trim(),
        use: insight.use.trim(),
        cite: citationsOf(insight.cite)[0],
      })),
      discovery: value.discovery.trim(),
      revision: value.revision.trim(),
      claim: value.claim.trim(),
      critique: value.critique.trim(),
      recipe: recipe.slice(0, 5).map((step) => [String(step[0]).trim(), String(step[1]).trim()]),
      success: value.success.trim(),
      failure: value.failure.trim(),
      tests: tests.slice(0, 4).map((row) => [String(row[0]).trim(), String(row[1]).trim(), String(row[2] ?? '').trim()]),
      outputs: outputs.slice(0, 6).map((row) => String(row).trim()),
      cites: [...new Set([...discovery, ...insights.map((insight) => citationsOf(insight.cite)[0]).filter(Boolean)])],
    }
  }
  const missingIds = packs.map((pack) => pack.id).filter((id) => !formation[id])
  for (const id of missingIds) if (!errors.some((error) => error.startsWith(id))) errors.push(`${id} was not written`)
  return { ok: errors.length === 0, errors, formation }
}

// Kept for callers that only need the clustering view of a set of claims.
export { clusterClaims }
