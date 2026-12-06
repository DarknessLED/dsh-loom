// A formation is not an audit trail.
//
// The derivation steps answered "how was this group clustered": thresholds, Jaccard, the weakest
// pair. That is a defence of the clustering. What a reader wants from an entry is a different
// question — how the *idea* took shape: what was assumed at the start, what the literature already
// had, what that made the assumption become, and what would show it wrong.
//
// InsightPro writes exactly that, in six fields: initial, finding, revision, connection, critique,
// blueprint. The difference matters: the first is reproducible and says nothing about the idea; the
// second is a piece of reasoning and can be wrong in ways a reader can argue with.
//
// The narrative is still built from the ledger and nothing else. Every "finding" line cites the
// claim it came from, years come from the work records, and a model that invents a paper is caught
// by `checkFormation` because the id is not in the pack.

import { claimRecords } from './insights.js'

export const FORMATION_FIELDS = ['initial', 'finding', 'revision', 'connection', 'critique', 'blueprint']

export const FORMATION_LABELS = {
  initial: '起点：原本想解决什么',
  finding: '查过之后：已经有人做了什么',
  revision: '因此改成',
  connection: '靠什么接起来',
  critique: '它最可能错在哪',
  blueprint: '怎么验证它',
}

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
  const fs = readFile ? null : null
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

export function renderFormationPrompt(packs) {
  const blocks = packs.map((pack) => {
    const lines = pack.members
      .map((m) => `[${m.id}] ${m.year ?? '年份未知'} · ${m.title || m.arxivId}: ${m.sentence || m.text}`)
      .join('\n')
    return `### 条目 ${pack.id}\n结论：${pack.statement}\n证据（按发表年份排序）：\n${lines}${pack.dropped ? `\n（另有 ${pack.dropped} 条未列出）` : ''}`
  })
  return [
    '你在替一个研究条目写「这个想法是怎么形成的」。读者要知道的是推理怎么演化的，不是聚类参数。',
    '',
    '对每个条目输出六个字段，全部中文，写成有人称、有时间顺序的话：',
    '- initial：起点。在看到下面这些证据之前，这个问题最朴素的做法是什么。一句话，动词开头。',
    '- finding：查过之后。按年份说明文献里已经有什么，每条以 [c-…] 结尾注明依据；说明它使起点假设的哪一部分不再成立。',
    '- revision：因此改成。起点被证据修正之后，这个条目现在主张什么。一句话。',
    '- connection：靠什么接起来。这些分散的句子凭什么能连成一个判断（共享的机制、同一个失败模式、同一组前提）。',
    '- critique：它最可能错在哪。给出一个具体的、可以被实验推翻的弱点，不要写「样本不足」这种套话。',
    '- blueprint：怎么验证它。3 到 5 步，每步一个动词开头的句子，能被执行。',
    '',
    '规则（违反任何一条都会被检查拒绝）：',
    '1. 只能使用上面列出的证据，不得引入任何未列出的论文、数字或结论。',
    '2. finding 里每一行都必须以 [c-…] 形式的编号结尾，编号必须来自该条目的证据列表。',
    '3. 年份未知就写「年份未知」，不要推测。',
    '4. 不要复述条目结论，要写它是怎么来的。',
    '5. 只输出 JSON，形如 {"entries":{"<条目id>":{"initial":"…","finding":"…","revision":"…","connection":"…","critique":"…","blueprint":["…"]}}}，不要任何解释。',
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

// The check that makes the narrative a claim rather than a story: every citation must exist in the
// pack, every field must be non-empty, and the blueprint must be executable steps rather than an
// adjective.
export function checkFormation(reply, packs) {
  const byId = new Map(packs.map((pack) => [pack.id, pack]))
  const parsed = parseFormationReply(reply)
  if (!parsed || typeof parsed !== 'object' || !parsed.entries) return { ok: false, errors: ['the reply is not the JSON that was asked for'], formation: null }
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
    const missing = FORMATION_FIELDS.filter((field) => {
      if (field === 'blueprint') return !Array.isArray(value.blueprint) || value.blueprint.length < 3
      return typeof value[field] !== 'string' || value[field].trim().length < 10
    })
    if (missing.length) {
      errors.push(`${id} is missing ${missing.join(', ')}`)
      continue
    }
    const known = new Set(pack.members.map((m) => m.id))
    const cited = [...String(value.finding).matchAll(/\[(c-[a-z0-9]+)\]/g)].map((match) => match[1])
    const invented = cited.filter((claimId) => !known.has(claimId))
    if (invented.length) {
      errors.push(`${id} cites ${invented.join(', ')}, which is not in its evidence`)
      continue
    }
    if (cited.length === 0) {
      errors.push(`${id} cites nothing in its finding`)
      continue
    }
    if (value.blueprint.length > 6) {
      errors.push(`${id} has ${value.blueprint.length} blueprint steps; five is enough`)
      continue
    }
    formation[id] = {
      initial: value.initial.trim(),
      finding: value.finding.trim(),
      revision: value.revision.trim(),
      connection: value.connection.trim(),
      critique: value.critique.trim(),
      blueprint: value.blueprint.map((step) => String(step).trim()).filter(Boolean).slice(0, 5),
      cites: cited,
    }
  }
  const missingIds = packs.map((pack) => pack.id).filter((id) => !formation[id])
  for (const id of missingIds) if (!errors.some((error) => error.startsWith(id))) errors.push(`${id} was not written`)
  return { ok: errors.length === 0, errors, formation }
}
