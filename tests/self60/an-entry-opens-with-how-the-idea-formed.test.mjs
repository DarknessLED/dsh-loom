import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renderEntryPage } from '../../src/panel/shelf-page.js'
import { loadEntry } from '../../src/panel/research.js'

function fixture(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-formation-page-'))
  fs.mkdirSync(path.join(root, 'research', 'out', 'insights'), { recursive: true })
  const entry = {
    id: 'ins-abc',
    kind: 'method',
    statement: 'The judge is the bottleneck.',
    direction: 'r2-score-noise',
    paperCount: 2,
    members: [
      { id: 'c-a', text: 'judge', sentence: 'The judge is noisy.', quote: 'The judge is noisy', arxivId: '2210.03629', evidenceIds: [] },
    ],
  }
  fs.writeFileSync(path.join(root, 'research', 'out', 'insights.json'), JSON.stringify({ entries: [entry] }))
  fs.writeFileSync(
    path.join(root, 'research', 'out', 'insights', 'derivation.json'),
    JSON.stringify({
      entries: { 'ins-abc': { steps: [{ title: '组成', detail: '两条引文共享 2 个罕见词。' }], counter: null } },
      corpus: { notes: ['只有 arXiv 全文。'] },
    }),
  )
  fs.writeFileSync(
    path.join(root, 'research', 'out', 'insights', 'formation.json'),
    JSON.stringify({
      by: 'auto/deepseek-v4.1-flash',
      entries: {
        'ins-abc': {
          initial: '测量判定器的准确率，把不准确的换掉。',
          finding: '2022 年有人测量了判定器的噪声 [c-a]。',
          revision: '把「准不准」改成「在什么条件下不可信」。',
          connection: '两篇都把失败定位在判定器与分布的交界。',
          critique: '换一个更强判定器后结论应消失。',
          blueprint: ['固定分布', '替换判定器', '比较翻转率'],
          cites: ['c-a'],
        },
      },
      ...overrides.formation,
    }),
  )
  return { root, entry }
}

test('the formation comes before the quotations, because it is the reason to read them', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  const formed = html.indexOf('这个想法是怎么形成的')
  const quotes = html.indexOf('支持它的引文')
  assert.ok(formed > 0, 'the formation heading is on the page')
  assert.ok(quotes > 0, 'the quotations heading is on the page')
  assert.ok(formed < quotes, 'the formation is above the quotations')
})

test('the six movements are laid out in the order a person would ask them', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  const order = ['起点', '查过之后', '因此改成', '靠什么接起来', '它最可能错在哪', '怎么验证它']
  let at = -1
  for (const label of order) {
    const next = html.indexOf(label, at + 1)
    assert.ok(next > at, label + ' appears after the previous movement')
    at = next
  }
})

test('a citation in the narrative points at the claim, not at a paper title', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /<code>c-a<\/code>/)
})

test('the clustering audit is folded away, and says what it is not', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /<details class="audit">/)
  assert.match(html, /聚类审计，不是形成过程/)
})

test('an entry without a derivation still says the audit is missing, not that it passed', () => {
  const { root } = fixture()
  fs.rmSync(path.join(root, 'research', 'out', 'insights', 'derivation.json'))
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /还没有推导记录/)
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

test('the formation says who wrote it, so a written story is not mistaken for a measurement', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /auto\/deepseek-v4\.1-flash/)
  assert.match(html, /没有引入任何未列出的论文/)
})
