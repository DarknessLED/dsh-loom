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
        summary: '判决器的噪声决定了评分能分辨的最小差别。',
        scene: '一个团队改了提示词，分数涨了三个点，但重跑一次又掉回去，他们不知道该信哪一次。',
        question: '判决器的噪声在多大程度上决定了评测能分辨的差别？',
        terms: [['判决噪声', '同一份输出被判定为通过或不通过的概率波动。']],
        insights: [{ plain: '心理测量学里，测量工具的方差要先于均值被估计。', use: '先测判决器的方差，再谈分数差异。', cite: '[c-a]' }],
        discovery: '2022 年已有工作测量判决器在分布外的失效 [c-a]；2024 年把失败归到判定与样本的耦合 [c-b]。',
        revision: '把「判决器准不准」改成「判决在什么条件下不可信」。',
        claim: '若判决噪声大于候选间差异，同一提示词的两次评测会给出相反的胜负。',
        recipe: [['测判决方差', '同一份输出重复判定二十次，记录通过率。'], ['定分辨下限', '用方差算出一个分数差要多大方可信。']],
        success: '噪声估计能预测哪些历史胜负会翻转。',
        failure: '翻转与噪声估计无关。',
        tests: [['重跑一致性', '同一提示词跑十次', '胜负是否稳定']],
        outputs: ['判决方差的估计', '分辨下限', '翻转预测'],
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
  for (const field of ['scene', 'question', 'insights', 'discovery', 'revision', 'claim', 'recipe', 'success', 'failure', 'tests', 'outputs']) {
    assert.match(prompt, new RegExp(field))
  }
  assert.match(prompt, /\[c-a\] 2022/)
  assert.match(prompt, /五步/)
})

test('a well-formed formation passes and keeps its citations', () => {
  const check = checkFormation(replyOf(), [factPack(entry, { years: new Map() })])
  assert.equal(check.ok, true, check.errors.join('; '))
  assert.deepEqual(check.formation['ins-abc'].cites.sort(), ['c-a', 'c-b'])
  assert.equal(check.formation['ins-abc'].recipe.length, 2)
})

test('a borrowed insight has to name a source in the entry', () => {
  const pack = factPack(entry, { years: new Map() })
  const invented = replyOf({ insights: [{ plain: '某篇没给过的论文说过这件事。', use: '直接用。', cite: '[c-zzz]' }] })
  assert.equal(checkFormation(invented, [pack]).ok, false)
  const uncited = replyOf({ insights: [{ plain: '某篇论文说过这件事。', use: '直接用。' }] })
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
