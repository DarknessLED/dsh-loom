import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renderEntryPage } from '../../src/panel/shelf-page.js'
import { loadEntry } from '../../src/panel/research.js'

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-formation-page-'))
  fs.mkdirSync(path.join(root, 'research', 'out', 'insights'), { recursive: true })
  const entry = {
    id: 'ins-abc',
    kind: 'method',
    statement: 'The judge is the bottleneck.',
    direction: 'r2-score-noise',
    paperCount: 2,
    members: [{ id: 'c-a', text: 'judge', sentence: 'The judge is noisy.', quote: 'The judge is noisy', arxivId: '2210.03629', evidenceIds: [] }],
  }
  fs.writeFileSync(path.join(root, 'research', 'out', 'insights.json'), JSON.stringify({ entries: [entry] }))
  fs.writeFileSync(
    path.join(root, 'research', 'out', 'insights', 'formation.json'),
    JSON.stringify({
      by: 'auto/deepseek-v4.1-flash',
      entries: {
        'ins-abc': {
          summary: '判决噪声决定了评测能分辨的最小差别。',
          scene: '一个团队改了提示词，分数涨了三个点，重跑又掉回去。',
          question: '判决噪声在多大程度上决定了评测能分辨的差别？',
          terms: [['判决噪声', '同一份输出被判定为通过或不通过的概率波动。']],
          insights: [{ plain: '心理测量学里方差先于均值被估计。', use: '先测判决器方差。', cite: 'c-a' }],
          discovery: '2022 年已有工作测量判决器噪声 [c-a]。',
          revision: '把「准不准」改成「在什么条件下不可信」。',
          claim: '若噪声大于候选差异，两次评测会给出相反胜负。',
          recipe: [['测判决方差', '同一份输出重复判定二十次。'], ['定分辨下限', '用方差算可分辨的最小差。']],
          success: '噪声估计能预测胜负翻转。',
          failure: '翻转与噪声无关。',
          tests: [['重跑一致性', '同一提示词跑十次', '胜负是否稳定']],
          outputs: ['噪声估计', '分辨下限'],
          cites: ['c-a'],
          novelty: {
            nearest: [{ id: 'ins-def', statement: 'Judging is noisy.', overlap: 0.42, shared: ['judge', 'noisy'], onlyHere: ['bottleneck'] }],
            closestClaims: [{ id: 'c-f', arxivId: '2501.00001', sentence: 'The judge is noisy under shift.', shared: ['judge', 'noisy'] }],
          },
        },
      },
    }),
  )
  fs.writeFileSync(
    path.join(root, 'research', 'out', 'insights', 'derivation.json'),
    JSON.stringify({
      entries: { 'ins-abc': { steps: [{ title: '组成', detail: '两条引文共享 2 个罕见词。' }], counter: null } },
      corpus: { notes: ['只有 arXiv 全文。'] },
    }),
  )
  return { root, entry }
}

test('the five movements appear in order, because they are the argument', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  const labels = ['1 · 问题', '2 · 洞察', '3 · 新颖性检查', '4 · 创意卡片', '5 · 研究蓝图']
  let at = -1
  for (const label of labels) {
    const next = html.indexOf(label, at + 1)
    assert.ok(next > at, label + ' appears after the previous movement')
    at = next
  }
  assert.ok(html.indexOf('这个想法是怎么形成的') < html.indexOf('支持它的引文'))
})

test('an insight names the claim it came from', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /来源：<code>c-a<\/code>/)
  assert.match(html, /心理测量学/)
})

test('the novelty check prints shared words and what only this entry has', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /重合度 42%/)
  assert.match(html, /只有这一条有：bottleneck/)
  assert.match(html, /2501\.00001/)
  assert.match(html, /不是模型判断/)
})

test('a nearest neighbour that is not near is called not-near, not new', () => {
  const { root } = fixture()
  const file = path.join(root, 'research', 'out', 'insights', 'formation.json')
  const store = JSON.parse(fs.readFileSync(file, 'utf8'))
  store.entries['ins-abc'].novelty.nearest[0].overlap = 0.05
  fs.writeFileSync(file, JSON.stringify(store))
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /这不是近邻/)
  assert.match(html, /不说明这条是新的/)
})

test('the card has steps, a claim, and what would count as failure', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /测判决方差/)
  assert.match(html, /可检验的主张/)
  assert.match(html, /失败：翻转与噪声无关/)
})

test('the blueprint carries the tests and the outputs', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /重跑一致性/)
  assert.match(html, /胜负是否稳定/)
  assert.match(html, /分辨下限/)
})

test('the clustering audit is folded away, and says what it is not', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /<details class="audit">/)
  assert.match(html, /聚类审计，不是形成过程/)
})

test('an entry without a formation says so instead of pretending', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-formation-missing-'))
  fs.mkdirSync(path.join(root, 'research', 'out'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'research', 'out', 'insights.json'),
    JSON.stringify({ entries: [{ id: 'ins-abc', kind: 'method', statement: 'x', members: [] }] }),
  )
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /还没有形成记录/)
  assert.match(html, /scripts\/research-form\.mjs/)
})

test('the page says who wrote it and which numbers were computed', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /auto\/deepseek-v4\.1-flash/)
  assert.match(html, /第三、五步的数字由脚本算出/)
})
