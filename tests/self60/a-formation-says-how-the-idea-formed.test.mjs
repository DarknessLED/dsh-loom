import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  checkFormation,
  factPack,
  noveltyCheck,
  parseFormationReply,
  renderFormationPrompt,
  yearOfArxiv,
} from '../../src/research/formation.js'
import { expandMember, isCut, sentenceAround } from '../../src/research/excerpt.js'

const entry = {
  id: 'ins-abc',
  statement: 'The judge is the bottleneck.',
  kind: 'method',
  direction: 'r2-score-noise',
  members: [
    { id: 'c-b', text: 'later sentence b', sentence: 'later sentence b.', quote: 'q b', arxivId: '2402.03300', evidenceIds: ['ev-1'] },
    { id: 'c-a', text: 'earlier sentence a', sentence: 'earlier sentence a.', quote: 'q a', arxivId: '2210.03629', evidenceIds: ['ev-2'] },
    { id: 'c-c', text: 'undated sentence c', sentence: 'undated sentence c.', quote: 'q c', arxivId: 'local', evidenceIds: [] },
  ],
}

function replyOf(overrides = {}) {
  return JSON.stringify({
    entries: {
      'ins-abc': {
        summary: '判决器的噪声决定了评测能分辨的最小差别，而多数评测只报一次分数，读者无法判断差别是否可信。',
        initial: '先假定分数差异来自模型能力：改一版提示词，跑一次评测，分数涨了就认为这一版更好。',
        scene:
          '一个团队改了一版提示词，评测分数涨了三个点，于是把改动合进主干；两周后另一个人重跑同一份评测，分数又掉回去。没有人动过模型，也没有人动过提示词，唯一变化的是判决器在两次运行里给出的通过与否。团队不知道该信哪一次，也不知道三个点在噪声里算不算一个点。',
        question: '当判决器本身有噪声时，一次评测给出的分数差，究竟在多大程度上反映了模型的差别，又在多大程度上只是同一份输出被读了两遍？',
        connection: '把评测当成一把尺子：先估计尺子的抖动幅度，再谈长度差。心理测量学里，方差先于均值被估计，测量的分辨力由抖动决定，而不是由刻度写得多细决定。',
        terms: [
          ['判决噪声', '同一份输出被同一判决器重复判定时，通过与否发生变化的幅度。'],
          ['分辨下限', '在给定噪声下，两个分数差要多大才可能被稳定区分。'],
        ],
        insights: [
          {
            title: '先测尺子的抖动',
            plain: '心理测量学不会先比较两组的均值，而是先估计测量工具自身的方差，因为工具抖动大于组间差异时，均值差没有意义。',
            use: '所以在比较两个提示词之前，先把同一份输出重复判定若干次，得到判决方差的估计，再决定要不要相信三个点。',
            cite: '[c-a]',
          },
          {
            title: '失效来自耦合',
            plain: '判决器的错误不是均匀撒开的，它与样本的难度、长度和格式耦合，因此一次评测里的噪声在不同子集上并不相同。',
            use: '这把「噪声有多大」变成「在哪些样本上更大」，于是置信区间要按子集算，而不是给一个全局数字。',
            cite: '[c-b]',
          },
        ],
        discovery:
          '2022 年的工作已经测量过判决器在分布外的失效，说明判决并非稳定函数 [c-a]。2024 年的工作进一步把失败归因到判定与样本的耦合，指出同一判决器在长样本和短样本上的错误率不同 [c-b]。这两条合起来，使「一次评测的分数差就是模型差别」这一起点假设不再成立：差别里混着一层与样本相关的判决抖动，而抖动的方向在两次运行之间可以相反。',
        revision: '把研究问题从「判决器准不准」改成「在什么条件下判决不可信」：以样本子集为单位估计判决方差，用方差反推评测的分辨下限。',
        claim: '若判决噪声在某个子集上大于候选提示词之间的分数差，那么同一提示词重复评测会以不低的比例给出相反的胜负；若重复评测的胜负完全稳定，这一主张即被推翻。',
        critique: '最脆的假设是判决抖动在两次运行之间独立同分布：如果判决器缓存了上一次的判定，重复评测会低估噪声，分辨下限就会被算小。',
        recipe: [
          ['测判决方差', '取固定样本，同一份输出重复判定二十次，记录通过率与置信区间，按样本长度分层。'],
          ['定分辨下限', '用分层方差算出一个分数差要多大才可能被稳定区分，给出最小可分辨差。'],
          ['回测历史胜负', '把分辨下限套到过去若干次评测上，看哪些胜负落在噪声里。'],
        ],
        success: '分层噪声估计能预测历史上哪些胜负会翻转：在留出的评测批次上，被标为噪声内的胜负，实际重跑翻转率明显高于被标为噪声外的胜负，且方向与预测一致。',
        failure: '如果翻转与噪声估计无关，或者重跑几乎不翻转，甚至噪声大的子集反而更稳定，那就说明噪声不是胜负的主要来源，这套解释应当被放弃，而不是回过头去调阈值让它看起来成立。',
        tests: [
          ['重跑一致性', '同一提示词在同一评测集上跑十次，记录每次胜负与分数差，看胜负是否稳定', '胜负翻转是否真的发生'],
          ['分层噪声', '按样本长度与难度分三层，各层重复判定二十次，比较层间方差', '噪声是否与样本特征耦合'],
        ],
        outputs: ['分层判决方差估计', '最小可分辨差', '历史胜负翻转预测', '重跑一致性报告'],
        ...overrides,
      },
    },
  })
}

test('an arxiv id carries its submission year, and a non-id carries none', () => {
  assert.equal(yearOfArxiv('2310.06770'), 2023)
  assert.equal(yearOfArxiv('9901.0001'), 1999)
  assert.equal(yearOfArxiv('local-file'), null)
})

test('the pack is chronological, because a formation is a story about time', () => {
  const pack = factPack(entry, { years: new Map([['2402.03300', 2024], ['2210.03629', 2022]]) })
  assert.deepEqual(pack.members.map((m) => m.id), ['c-a', 'c-b', 'c-c'])
  assert.equal(pack.members[0].year, 2022)
  assert.equal(pack.members[2].year, null)
})

test('the prompt asks for the five movements, not for a summary', () => {
  const prompt = renderFormationPrompt([factPack(entry, { years: new Map([['2210.03629', 2022]]) })])
  for (const field of ['scene', 'question', 'initial', 'connection', 'insights', 'discovery', 'revision', 'claim', 'critique', 'recipe', 'success', 'failure', 'tests', 'outputs']) {
    assert.match(prompt, new RegExp(field))
  }
  assert.match(prompt, /\[c-a\] 2022/)
  assert.match(prompt, /五步/)
})

test('a well-formed formation passes and keeps its citations', () => {
  const check = checkFormation(replyOf(), [factPack(entry, { years: new Map() })])
  assert.equal(check.ok, true, check.errors.join('; '))
  assert.deepEqual(check.formation['ins-abc'].cites.sort(), ['c-a', 'c-b'])
  assert.equal(check.formation['ins-abc'].recipe.length, 3)
})

test('a borrowed insight has to name a source in the entry', () => {
  const pack = factPack(entry, { years: new Map() })
  const invented = replyOf({ insights: [{ title: '借用', plain: '某篇没给过的论文说过这件事，而且这句话足够长以通过长度检查，因为它描述了判决噪声如何影响评测。', use: '直接用这条判断来改设计，不做任何核实。', cite: '[c-zzz]' }] })
  assert.equal(checkFormation(invented, [pack]).ok, false)
  const uncited = replyOf({ insights: [{ title: '借用', plain: '某篇论文说过这件事，而且这句话足够长以通过长度检查，因为它描述了判决噪声如何影响评测。', use: '直接用这条判断来改设计，不做任何核实。' }] })
  assert.equal(checkFormation(uncited, [pack]).ok, false)
})

test('a discovery line that cites nothing is not a novelty check', () => {
  const pack = factPack(entry, { years: new Map() })
  const check = checkFormation(replyOf({ discovery: '前人已经做过类似的事。' }), [pack])
  assert.equal(check.ok, false)
  assert.match(check.errors.join(' '), /discovery/)
})

test('a card with one step and a plan with no test are both refused', () => {
  const pack = factPack(entry, { years: new Map() })
  assert.equal(checkFormation(replyOf({ recipe: [['只有一步', '做点什么']] }), [pack]).ok, false)
  assert.equal(checkFormation(replyOf({ tests: [] }), [pack]).ok, false)
  assert.equal(checkFormation(JSON.stringify({ entries: {} }), [pack]).ok, false)
})

test('a reply wrapped in prose is still read', () => {
  const pack = factPack(entry, { years: new Map() })
  assert.equal(checkFormation('结果如下：\n' + replyOf() + '\n完。', [pack]).ok, true)
  assert.ok(parseFormationReply(replyOf()))
})

test('the novelty check is computed from shared words, not asserted', () => {
  const other = {
    id: 'ins-other',
    statement: 'Judging is noisy under distribution shift.',
    paperCount: 3,
    members: [{ id: 'c-x', sentence: 'Judging is noisy under distribution shift and the judge is a bottleneck.' }],
  }
  const claims = [
    { id: 'c-foreign', arxivId: '2501.00001', sentence: 'The judge is a bottleneck when scoring is noisy.' },
    { id: 'c-own', sentence: 'unrelated sandbox escape through a shared kernel' },
  ]
  const check = noveltyCheck(entry, { entries: [other, entry], claims: [...claims, ...entry.members] })
  assert.equal(check.nearest.length, 1)
  assert.equal(check.nearest[0].id, 'ins-other')
  assert.ok(check.nearest[0].shared.includes('judge'))
  assert.ok(check.nearest[0].overlap > 0)
  assert.equal(check.closestClaims[0].id, 'c-foreign')
  assert.ok(!check.closestClaims.some((row) => row.id === 'c-own'), 'a claim sharing no topic is not prior work')
})

test('a sentence cut mid-clause is widened from the snapshot, and a whole one is left alone', () => {
  const body = '<p>Prompt injection has been dubbed the #1 security risk. In this type of attack, the user injects carefully chosen strings into the data. Because LLMs scan their entire input.</p>'
  const widened = sentenceAround(body, 'user injects carefully chosen strings')
  assert.match(widened, /In this type of attack/)
  assert.match(widened, /scan their entire input/)
  assert.equal(sentenceAround(body, 'not in this page'), null)
  assert.equal(isCut('a complete sentence.'), false)
  assert.equal(isCut('Prompt injection has been dub'), true)
})

test('the member is widened when the snapshot is there, and left alone when it is not', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-excerpt-'))
  fs.mkdirSync(path.join(home, 'research', 'ledger', 'blobs'), { recursive: true })
  fs.writeFileSync(
    path.join(home, 'research', 'ledger', 'blobs', 'abc123.txt'),
    '<p>Prompt injection has been dubbed the #1 security risk. In this type of attack, the user injects strings. Because LLMs scan.</p>',
  )
  const member = { id: 'c-a', sentence: 'In this type of attack, the user', quote: 'the user injects strings', evidenceIds: ['ev-1'] }
  const widened = expandMember(member, { home, evidenceHashes: new Map([['ev-1', 'abc123']]) })
  assert.equal(widened.widened, true)
  assert.match(widened.sentence, /scan/)
  const missing = expandMember(member, { home, evidenceHashes: new Map([['ev-1', 'nope']]) })
  assert.equal(missing.sentence, 'In this type of attack, the user')
  fs.rmSync(home, { recursive: true, force: true })
})
