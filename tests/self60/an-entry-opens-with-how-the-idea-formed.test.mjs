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
          summary: '判决噪声决定了评测能分辨的最小差别，而多数评测只报一次分数。',
          initial: '先假定分数差异来自模型能力：改一版提示词，跑一次评测，分数涨了就认为更好。',
          scene: '一个团队改了提示词，分数涨了三个点，两周后重跑又掉回去，没人动过模型。',
          question: '当判决器本身有噪声时，一次评测的分数差在多大程度上反映模型差别？',
          connection: '把评测当成一把尺子：先估计尺子的抖动幅度，再谈长度差。',
          terms: [
            ['判决噪声', '同一份输出被重复判定时通过与否变化的幅度。'],
            ['分辨下限', '在给定噪声下两个分数差要多大才能被稳定区分。'],
          ],
          insights: [
            { title: '先测尺子的抖动', plain: '心理测量学里方差先于均值被估计，工具抖动大于组间差异时均值差没有意义。', use: '先测判决方差，再决定要不要相信三个点。', cite: 'c-a' },
            { title: '失效来自耦合', plain: '判决错误与样本难度、长度耦合，因此噪声在不同子集上并不相同。', use: '置信区间要按子集算。', cite: 'c-a' },
          ],
          discovery: '2022 年的工作测量过判决器在分布外的失效 [c-a]，使「一次评测的分数差就是模型差别」不再成立。',
          revision: '把问题从「判决器准不准」改成「在什么条件下判决不可信」。',
          claim: '若判决噪声大于候选间差异，同一提示词重复评测会给出相反的胜负。',
          critique: '最脆的假设是判决抖动独立同分布；若缓存了上次判定，噪声会被低估。',
          recipe: [
            ['测判决方差', '固定样本，同一份输出重复判定二十次，按样本长度分层记录。'],
            ['定分辨下限', '用分层方差算出一个分数差要多大才能被稳定区分。'],
            ['回测历史', '把分辨下限套到过去若干次评测上，看哪些胜负落在噪声里。'],
          ],
          success: '分层噪声估计能预测历史上哪些胜负会翻转，且方向与预测一致。',
          failure: '若翻转与噪声估计无关，说明噪声不是胜负的主要来源，这套解释就该被放弃。',
          tests: [
            ['重跑一致性', '同一提示词在同一评测集上跑十次，记录每次胜负与分数差。', '胜负翻转是否真的发生'],
            ['分层噪声', '按样本长度与难度分三层，各层重复判定二十次，比较层间方差。', '噪声是否与样本特征耦合'],
          ],
          outputs: ['分层判决方差估计', '最小可分辨差', '历史胜负翻转预测', '重跑一致性报告'],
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

test('the page has the five stage tabs, in the order the argument runs', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  const labels = ['>问题<', '>洞察<', '>新颖性核查<', '>创意卡片<', '>研究蓝图<']
  let at = -1
  for (const label of labels) {
    const next = html.indexOf(label, at + 1)
    assert.ok(next > at, label + ' appears after the previous tab')
    at = next
  }
  assert.match(html, /第 1 步，共 5 步/)
})

test('step one opens with a scene and the question it forces', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /想象这样一个情境/)
  assert.match(html, /class="ip-question"/)
  assert.match(html, /判决噪声/)
  assert.match(html, /最初的想法/)
})

test('step two names each borrowed insight and what it changes', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /来自条目证据的洞察 1/)
  assert.match(html, /它在这里怎么用/)
  assert.match(html, /把这些观察结合起来/)
  assert.match(html, /先测尺子的抖动/)
})

test('step three shows the idea being revised, not just compared', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /最初的想法/)
  assert.match(html, /阅读前人论文后的发现/)
  assert.match(html, /修改后的问题/)
  assert.match(html, /重合度 42%/)
  assert.match(html, /只有这一条有：bottleneck/)
  assert.match(html, /这不是近邻|不能证明剩下的想法是新颖的/)
})

test('step four is a card with steps, a contribution and its weakest point', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /测判决方差/)
  assert.match(html, /这篇论文需要做出的贡献/)
  assert.match(html, /这个想法最可能错在哪/)
  assert.match(html, /缓存了上次判定/)
})

test('step five carries numbered tests, support and what would weaken it', () => {
  const { root } = fixture()
  const html = renderEntryPage(loadEntry(root, 'ins-abc'))
  assert.match(html, /检验 1/)
  assert.match(html, /这能说明什么/)
  assert.match(html, /支持它的证据/)
  assert.match(html, /削弱它的结果/)
  assert.match(html, /拟议的检验，不是结果/)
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
  assert.match(html, /由脚本算出/)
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
