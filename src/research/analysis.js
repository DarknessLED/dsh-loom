/**
 * How one entry was derived, step by step, and what would weaken it.
 *
 * An entry's statement is one sentence. A reader who only sees that sentence
 * cannot tell whether the sentence was found or manufactured: the grouping, the
 * choice of the representative sentence, the threshold, and the counter-examples
 * are all invisible. So they are computed here and printed — every step names
 * the numbers it used, so a reader can re-run the same ledger and get the same
 * page.
 *
 * Nothing here calls a model. The derivation is arithmetic over the claims the
 * ledger already holds, which is the only kind of account that can be checked.
 */

import { clusterClaims, termsOf } from './insights.js'

/** Words that turn a claim into a caveat rather than a finding. */
const NEGATIVE_CUES =
  /\b(no|not|never|none|without|cannot|can't|does not|do not|fails?|failed|worse|less|fewer|degrades?|hurts?|hurts|isn't|aren't|unreliable|unstable)\b/i

/** Words that mark a claim as arguing against something rather than adding to it. */
const CONTRAST_CUES = /\b(however|but|although|though|contradict\w*|inconsisten\w*|disagree\w*|mixed|conflict\w*|despite|whereas)\b/i

function jaccard(a, b) {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const term of a) if (b.has(term)) shared += 1
  return shared / (a.size + b.size - shared)
}

/**
 * Whether a sentence negates, and which word did it.
 *
 * The polarity is read, not inferred: the matched cue is returned so the page
 * can show the word that made the call. A reader who disagrees with the cue can
 * see exactly what was matched.
 */
export function polarityOf(text) {
  const source = String(text ?? '')
  const negative = NEGATIVE_CUES.exec(source)
  const contrast = CONTRAST_CUES.exec(source)
  return {
    negative: Boolean(negative),
    contrast: Boolean(contrast),
    cue: negative?.[0] ?? contrast?.[0] ?? null,
  }
}

/** Term → how many members contain it. The grouping's own evidence, counted. */
export function termProfile(members) {
  const counts = new Map()
  for (const member of Array.isArray(members) ? members : []) {
    const terms = termsOf(member?.sentence ?? member?.text ?? '')
    for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1)
  }
  return counts
}

/**
 * The terms shared by at least two members, most widely shared first.
 *
 * `pool` is the corpus the group was carved out of. Without it, "shared words"
 * are whatever the members happen to repeat — and every introduction in this
 * corpus opens with "large language models", so the subject of an entry printed
 * as boilerplate. With it, a word most of the corpus uses is dropped: it is the
 * corpus talking, not the group.
 */
export function sharedTerms(members, { limit = 10, pool = null, commonShare = 0.3 } = {}) {
  const counts = termProfile(members)
  let furniture = null
  if (Array.isArray(pool) && pool.length >= 8) {
    const df = new Map()
    for (const claim of pool) {
      for (const term of termsOf(claim?.sentence ?? claim?.text ?? '')) df.set(term, (df.get(term) ?? 0) + 1)
    }
    const ceiling = pool.length * commonShare
    furniture = new Set([...df.entries()].filter(([, count]) => count > ceiling).map(([term]) => term))
  }
  return [...counts.entries()]
    .filter(([term, count]) => count >= 2 && !furniture?.has(term))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term, count]) => ({ term, count }))
}

/**
 * The weakest link in the group: the smallest similarity from the medoid to any
 * other member. If the threshold is 0.2 and this is 0.21, the group is one
 * sentence away from falling apart, and the page should say so.
 */
export function weakestLink(members) {
  const list = Array.isArray(members) ? members : []
  if (list.length < 2) return null
  const terms = list.map((member) => termsOf(member?.sentence ?? member?.text ?? ''))
  let best = 0
  let bestScore = -1
  for (let i = 0; i < list.length; i += 1) {
    let score = 0
    for (let j = 0; j < list.length; j += 1) if (i !== j) score += jaccard(terms[i], terms[j])
    if (score > bestScore) {
      bestScore = score
      best = i
    }
  }
  let weakest = { score: 1, withId: null }
  for (let j = 0; j < list.length; j += 1) {
    if (j === best) continue
    const score = jaccard(terms[best], terms[j])
    if (score < weakest.score) weakest = { score, withId: list[j]?.id ?? null }
  }
  return { fromId: list[best]?.id ?? null, ...weakest, mean: bestScore / Math.max(1, list.length - 1) }
}

/**
 * Would this group survive a different threshold?
 *
 * The threshold is the one free number in the clustering, and an entry that only
 * exists at 0.2 is a different claim from one that survives at 0.12 and 0.28.
 * Both are re-run on the group's own members, so the answer is about this group,
 * not about the corpus.
 */
export function thresholdSplit(members, threshold) {
  const list = Array.isArray(members) ? members : []
  const base = Number.isFinite(Number(threshold)) ? Number(threshold) : 0.2
  // `clusterClaims` wants ledger-shaped claims (`quotes` is a list); an entry's
  // members carry a single `quote`. Converting back here keeps the re-run honest
  // instead of teaching the clusterer a second shape.
  const asClaims = list.map((member) => ({
    ...member,
    text: member?.text ?? member?.sentence ?? '',
    sentence: member?.sentence ?? member?.text ?? '',
    quotes: Array.isArray(member?.quotes) ? member.quotes : member?.quote ? [member.quote] : [],
  }))
  const at = (value) =>
    clusterClaims(asClaims, { threshold: value, minMembers: 2, maxEntries: list.length })
  const loose = at(base * 0.6)
  const tight = at(base * 1.4)
  return {
    base,
    loose: base * 0.6,
    tight: base * 1.4,
    looseGroups: loose.length,
    tightGroups: tight.length,
    // The entry is the largest group at the base threshold; it survives a
    // threshold if that many members still cluster together at it.
    survivesLoose: loose.some((entry) => (entry.members ?? []).length >= list.length),
    survivesTight: tight.some((entry) => (entry.members ?? []).length >= list.length),
  }
}

/**
 * Claims that argue against this entry, or the record that none were found.
 *
 * Two ways a claim can count as a counter-example: it shares the entry's subject
 * words but negates (one side says "does not help", the other says "helps"), or
 * it shares them and is phrased as an objection. A search that finds nothing
 * must say so — silence reads as "no such paper exists", which is a stronger
 * claim than "we looked and missed it".
 */
export function counterEvidence(entry, pool, { limit = 5, commonShare = 0.3 } = {}) {
  const members = Array.isArray(entry?.members) ? entry.members : []
  const inGroup = new Set(members.map((member) => member?.id).filter(Boolean))
  // The subject of an entry is the words at least two of its claims share. A
  // claim that does not use those words is not talking about this entry, and
  // counting it as agreement or disagreement would be counting the wrong thing.
  const subject = sharedTerms(members, { limit: 8, pool, commonShare })
  const subjectTerms = new Set(subject.map((item) => item.term))
  const majorityNegative =
    members.filter((member) => polarityOf(member?.sentence ?? member?.text).negative).length * 2 >
    members.length
  const against = []
  let onSubject = 0
  for (const claim of Array.isArray(pool) ? pool : []) {
    if (!claim || inGroup.has(claim.id)) continue
    const terms = termsOf(claim.sentence ?? claim.text ?? '')
    let hits = 0
    for (const term of subjectTerms) if (terms.has(term)) hits += 1
    // One of the entry's subject words is the bar. Two was tried and it missed
    // the sentence that matters most: a counter-claim usually paraphrases
    // ("does not save compute" against "saves compute"), so it shares fewer
    // surface words than an agreement does. The polarity test does the
    // discriminating; the subject word only says it is the same topic.
    if (hits < 1) continue
    onSubject += 1
    const polarity = polarityOf(claim.sentence ?? claim.text ?? '')
    const opposes = polarity.negative !== majorityNegative
    // A bare "however" is how every introduction turns a corner, so a contrast
    // cue alone needs two subject words behind it. A real polarity flip is the
    // stronger signal and stands on one: "does not help" shares fewer surface
    // words with "helps" than an agreement does.
    if (!opposes && !(polarity.contrast && hits >= 2)) continue
    against.push({
      id: claim.id,
      arxivId: claim.arxivId ?? null,
      title: claim.title ?? null,
      why: opposes
        ? `与这一组的主调（${majorityNegative ? '否定' : '肯定'}）相反：「${polarity.cue}」`
        : `以反驳或转折的口吻写：「${polarity.cue}」`,
      sentence: claim.sentence ?? claim.text ?? '',
      hits,
    })
  }
  against.sort((a, b) => b.hits - a.hits || String(a.id).localeCompare(String(b.id)))
  return {
    searched: Array.isArray(pool) ? pool.length : 0,
    subject: subject.map((item) => item.term),
    rule: '用到这一组至少一个主题词，且语气与这一组的主调相反',
    onSubject,
    found: against.slice(0, limit),
    total: against.length,
    agreeing: Math.max(0, onSubject - against.length),
  }
}

/**
 * The whole derivation, as steps a reader can follow.
 *
 * Each step carries its own numbers: how many claims, which shared words, the
 * weakest similarity, the threshold, the counter-example count. A step that has
 * no number to show is a sentence about process, and those are the ones that
 * make a page look confident without being checkable.
 */
export function deriveSteps(entry, { threshold = 0.2, counter = null, pool = null } = {}) {
  const members = Array.isArray(entry?.members) ? entry.members : []
  const papers = new Set(members.map((member) => member?.arxivId).filter(Boolean))
  const shared = sharedTerms(members, { pool })
  const weakest = weakestLink(members)
  const split = thresholdSplit(members, threshold)
  const lead = members[0] ?? null
  const steps = []

  steps.push({
    title: '先有句子，才有条目',
    detail: `账本里有 ${members.length} 条 claim 落在这一组，来自 ${papers.size} 篇论文。每条 claim 都是某篇论文正文里被逐字摘下的句子，存进账本时用 SHA-256 锁住原文，所以下面每个字都能回到那一页去核。`,
  })

  steps.push({
    title: '按共有的罕见词归组',
    detail: shared.length
      ? `这 ${members.length} 条 claim 共有的词（至少两条同时出现）：${shared
          .map((item) => `${item.term}（${item.count} 条）`)
          .join('、')}。分组用的是这些词的重合度，不是模型读完之后觉得它们像。`
      : '这组没有两条以上共有的词，说明它们是被更宽的阈值拉在一起的：这本身是这一页最该被质疑的地方。',
  })

  steps.push({
    title: '这一组最松的地方',
    detail: `组里任意两条之间，重合度最低的一对是 ${weakest ? weakest.score.toFixed(3) : '—'}（${weakest?.fromId ?? '—'} 与 ${
      weakest?.withId ?? '—'
    }）。分组时比的是「这一条与整组已积累的词集」，不是「与代表句」，所以成员之间可以并不像——这是这一页最该被质疑的地方：${
      weakest && weakest.score < threshold ? `它低于 0.2 的门槛` : `它接近门槛`
    }。`,
  })

  steps.push({
    title: '代表句是怎么挑的',
    detail: weakest
      ? `在组内逐条算它与其余各条的相似度并求和，和最大的那条成为代表句（账本 id ${weakest.fromId}），平均相似度 ${Number(
          weakest.mean ?? 0,
        ).toFixed(3)}。它只是「最像大家的那一条」，不是最权威的一条，也不是最长的一条。`
      : '这一组只有一条 claim，代表句就是它本身，没有可比的平均相似度。',
  })

  steps.push({
    title: '换个阈值会怎样',
    detail: `把阈值放宽到 ${split.loose.toFixed(2)}，这一组${split.survivesLoose ? '仍然完整' : '会被拆开'}；收紧到 ${split.tight.toFixed(
      2,
    )}，${split.survivesTight ? '仍然完整' : '会被拆开'}。两种阈值下组数分别是 ${split.looseGroups} 与 ${split.tightGroups} —— 如果两个数相差很大，说明这一页的边界主要由阈值决定，而不是由证据决定。`,
  })

  steps.push({
    title: '类型是从措辞读出来的',
    detail: kindDetail(entry, lead),
  })

  if (counter) {
    steps.push({
      title: '找过反例，结果在这里',
      detail: counter.found.length
        ? `在 ${counter.searched} 条 claim 里，有 ${counter.onSubject} 条谈的是同一个主题（${counter.subject.join('、')}）；其中 ${counter.total} 条的语气与这一组相反，下面全部列出。这一页不是只挑同向证据：${counter.agreeing} 条同向、${counter.total} 条反向，都写在这里。`
        : `在 ${counter.searched} 条 claim 里，有 ${counter.onSubject} 条谈的是同一个主题（${counter.subject.join('、')}），其中没有一条与这一组相反。这是「没找到」，不是「不存在」：语料只覆盖 arXiv 上有 HTML 全文的那部分，只有英文，且受检索词限制。`,
    })
  }
  return steps
}

function kindDetail(entry, lead) {
  const text = lead?.sentence ?? lead?.text ?? ''
  const polarity = polarityOf(text)
  if (entry?.kind === 'taste') {
    return `代表句里出现「${polarity.cue ?? '否定词'}」，所以归为「取舍」——它说的是不要做什么，而不是怎么做。这一步只读了措辞，可能把一句普通的否定读成一条边界。`
  }
  if (entry?.kind === 'anomaly') {
    return `代表句里出现「${polarity.cue ?? '转折词'}」，所以归为「反常」——它写的是某处与预期不符。辞令上的转折不等于证据上的冲突，真正的冲突只看反例那一节。`
  }
  return '代表句里没有否定词也没有转折词，所以归为「方法」——它描述一个做法。这是最弱的一类判断：缺席的否定词也可能只是这一句没写。'
}

/**
 * What the corpus itself leaves out, stated once per page.
 *
 * Bias in this library is not a matter of which papers were quoted; it is which
 * papers could be quoted at all. Those margins are counted from the ledger and
 * the direction files, not estimated.
 */
export function corpusNotes({ directions = {}, claims = 0, entries = 0, works = 0, unlocated = 0 } = {}) {
  const names = Object.keys(directions ?? {})
  const notes = [
    '语料只有 arXiv 上带 HTML 全文的那部分论文：读不到 PDF 里的图与附录，也读不到没有渲染成 HTML 的 2020 年以前的经典。',
    `检索按 ${names.length || '若干'} 个方向的英文检索词做，英文以外的文献一条都没有。`,
    `这一页的每一条都来自 ${claims} 条 claim（共 ${entries} 条条目、${works} 篇 work）中的某几条；没被读到全文的论文不会出现在这里。`,
  ]
  if (unlocated) notes.push(`另有 ${unlocated} 条 claim 没有定位符：它们进了分组，但没法指回正文的哪一节，复核时只能看引文本身。`)
  return notes
}
