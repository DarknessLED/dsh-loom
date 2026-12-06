import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderEntryPage } from '../../src/panel/shelf-page.js'

const entry = {
  id: 'ins-abc',
  direction: 'r3-budget-stop',
  kind: 'method',
  statement: 'Successive halving keeps the top configurations and doubles the budget.',
  gloss: '逐次减半每轮只留下最有希望的一批配置，把预算翻倍给它们。',
  paperCount: 3,
  members: [
    {
      id: 'c-1',
      arxivId: '1603.06560',
      locator: '§4.1: the algorithm',
      quote: 'Successive halving keeps the top configurations and doubles the budget.',
      sentence: 'Successive halving keeps the top configurations and doubles the budget.',
      zh: '逐次减半每轮保留表现最好的一批配置，并把预算加倍。',
    },
  ],
  derivation: {
    steps: [
      { title: '先有句子，才有条目', detail: '账本里有 3 条 claim 落在这一组，来自 3 篇论文。' },
      { title: '这一组最松的地方', detail: '组里任意两条之间，重合度最低的一对是 0.131。' },
      { title: '找过反例，结果在这里', detail: '在 1987 条 claim 里，12 条谈的是同一个主题；其中 1 条相反。' },
    ],
    counter: {
      searched: 1987,
      subject: ['successive', 'halving'],
      onSubject: 12,
      agreeing: 11,
      total: 1,
      rule: '用到这一组至少一个主题词，且语气与这一组的主调相反',
      found: [
        {
          id: 'c-9',
          arxivId: '1802.02219',
          why: '与这一组的主调（肯定）相反：「not」',
          sentence: 'Successive halving does not help when the ranking is noisy.',
        },
      ],
    },
  },
  corpus: {
    notes: ['语料只有 arXiv 上带 HTML 全文的那部分论文。', '检索按 9 个方向的英文检索词做。'],
  },
  quoteCredit: 'auto/deepseek-v4.1-flash',
}

test('the page walks through the derivation instead of asserting it', () => {
  // The audit is no longer the page's headline — the formation is. The numbers stay,
  // folded under the formation, and this test keeps them from quietly disappearing.
  const html = renderEntryPage(entry)
  assert.ok(html.includes('这些数字是怎么算的'))
  assert.ok(html.includes('先有句子，才有条目'))
  assert.ok(html.includes('重合度最低的一对是 0.131'), 'the number has to survive to the page')
  assert.ok(html.includes('不经过模型'))
})

test('counter-evidence is printed with the counts that produced it', () => {
  const html = renderEntryPage(entry)
  assert.ok(html.includes('反例'))
  assert.ok(html.includes('1987 条 claim'))
  assert.ok(html.includes('11 条同向'))
  assert.ok(html.includes('Successive halving does not help when the ranking is noisy.'))
})

test('a search that found nothing says so, and says what that means', () => {
  const empty = {
    ...entry,
    derivation: { ...entry.derivation, counter: { ...entry.derivation.counter, total: 0, found: [], agreeing: 12 } },
  }
  const html = renderEntryPage(empty)
  assert.ok(html.includes('没有找到相反的句子'))
  assert.ok(html.includes('不是「不存在」'))
})

test('a translation sits beside the quotation, never instead of it', () => {
  const html = renderEntryPage(entry)
  assert.ok(html.includes('Successive halving keeps the top configurations'), 'the original stays')
  assert.ok(html.includes('译文：逐次减半每轮保留表现最好的一批配置'))
  assert.ok(html.includes('auto/deepseek-v4.1-flash'), 'the page names who translated it')
  assert.ok(html.includes('以英文原文为准'))
})

test('the corpus margins are on the page, not in a README', () => {
  const html = renderEntryPage(entry)
  assert.ok(html.includes('这份语料没覆盖什么'))
  assert.ok(html.includes('arXiv 上带 HTML 全文'))
})

test('an entry with no derivation says so instead of showing a blank reassurance', () => {
  const bare = { ...entry, derivation: null }
  const html = renderEntryPage(bare)
  assert.ok(html.includes('还没有推导记录'))
  assert.ok(html.includes('research-derive.mjs'))
})
