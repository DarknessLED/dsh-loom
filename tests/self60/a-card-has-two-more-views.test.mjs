import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { renderIdeaCardPage, renderTechPage, renderInsightsPage } from '../../src/panel/shelf-page.js'
import { routeResearch } from '../../src/panel/research.js'

const ENTRY = {
  id: 'ins-abc123',
  statement: 'Indirect prompt injection blurs the line between data and instructions.',
  gloss: '间接注入把数据与指令的界线抹平了。',
  kind: 'method',
  direction: 'r6-containment',
  paperCount: 3,
  members: [
    { id: 'c-1', arxivId: '2403.14720', locator: '§1', quote: 'When LLM systems have access to external data sources they are at risk.', zh: '当系统能读外部数据时就有风险。' },
  ],
  formation: {
    summary: '一段摘要。',
    question: '系统凭什么相信这段文本？',
    revision: '把信任从位置挪到请求本身。',
    claim: '一条贡献。',
    critique: '最可能错在把边界当成静态的。',
    success: '支持它的结果。',
    failure: '能推翻它的结果。',
    insights: [{ title: 'SQL 注入的教训', plain: '不是过滤字符，而是固定语法。', use: '把外部文本限制在槽位里。', cite: 'c-1' }],
    recipe: [['界定攻击面', '列出会读的全部入口。'], ['构造样本', '每个入口埋一条注入。']],
    tests: [['跨入口对照', '三个入口各埋一条。', '说明隔离是否作用于共用通道。']],
    novelty: { nearest: [{ id: 'ins-def', overlap: 0.08, statement: '另一条条目。' }] },
  },
  formationBy: 'auto/deepseek-v4.1-flash',
  derivation: { counter: { total: 400, agreeing: 120, subject: 30, found: 2 } },
  runs: {},
}

test('an idea card is one sheet: claim, recipe, tests, and what would break it', () => {
  const html = renderIdeaCardPage(ENTRY)
  assert.match(html, /完整创意卡片/)
  assert.match(html, /需要做出的贡献/)
  assert.match(html, /最可能错在哪/)
  assert.match(html, /界定攻击面/)
  assert.match(html, /怎么检验/)
  assert.match(html, /这条卡片由 auto\/deepseek-v4\.1-flash 依据账本里的引文写成/)
  assert.match(html, /\/insights\/ins-abc123\/tech/)
})

test('the technical summary counts its sources instead of asserting them', () => {
  const html = renderTechPage(ENTRY)
  assert.match(html, /技术概要/)
  assert.match(html, /2403\.14720/)
  assert.match(html, /译文：当系统能读外部数据时就有风险。/)
  assert.match(html, /8\.0%/) // 0.08 overlap, printed as a percentage
  assert.match(html, /找到 2 条相反结论/)
  assert.match(html, /超出这个语料的新颖性没有核对/)
})

test('every entry card offers both views', () => {
  const html = renderInsightsPage([ENTRY])
  assert.match(html, /\/insights\/ins-abc123\/card/)
  assert.match(html, /\/insights\/ins-abc123\/tech/)
})

test('the two views are routes, not fragments of the entry page', () => {
  const root = mkdtempSync(join(tmpdir(), 'loom-views-'))
  mkdirSync(join(root, 'research', 'out'), { recursive: true })
  writeFileSync(join(root, 'research', 'out', 'insights.json'), JSON.stringify({ entries: [ENTRY] }))
  const ask = (path) => routeResearch({ root }, { method: 'GET', url: path, headers: { accept: 'text/html' } })
  const card = ask('/dsh-loom/research/insights/ins-abc123/card')
  assert.equal(card.status, 200)
  assert.match(card.body, /完整创意卡片/)
  const tech = ask('/dsh-loom/research/insights/ins-abc123/tech')
  assert.equal(tech.status, 200)
  assert.match(tech.body, /技术概要/)
  const nope = ask('/dsh-loom/research/insights/ins-abc123/nope')
  assert.equal(nope.status, 404)
})
