import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  checkFormation,
  factPack,
  parseFormationReply,
  renderFormationPrompt,
  yearOfArxiv,
} from '../../src/research/formation.js'
import { expandMember, isCut, sentenceAround, stripTags } from '../../src/research/excerpt.js'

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
        initial: '测量判定器的准确率，把不准确的换掉。',
        finding: '2022 年已经有工作测量判定器在分布外失效 [c-a]；2024 年把失败归到判定与样本的耦合 [c-b]。',
        revision: '把「判定器准不准」改成「判决在什么条件下不可信」。',
        connection: '两篇都把失败定位在判定器与任务分布的交界，而不是模型能力。',
        critique: '如果换一个更强的判定器，结论应当消失；不消失就说明机制判断错了。',
        blueprint: ['固定任务分布', '替换判定器', '比较判决翻转率'],
        ...overrides,
      },
    },
  })
}

test('an arxiv id carries its submission year, and a non-id carries none', () => {
  assert.equal(yearOfArxiv('2310.06770'), 2023)
  assert.equal(yearOfArxiv('9901.0001'), 1999)
  assert.equal(yearOfArxiv('local-file'), null)
  assert.equal(yearOfArxiv(null), null)
})

test('the pack is chronological, because a formation is a story about time', () => {
  const pack = factPack(entry, { years: new Map([['2402.03300', 2024], ['2210.03629', 2022]]) })
  assert.deepEqual(pack.members.map((m) => m.id), ['c-a', 'c-b', 'c-c'])
  assert.equal(pack.members[0].year, 2022)
  assert.equal(pack.members[2].year, null)
})

test('an entry with more evidence than the window says what it dropped', () => {
  const many = { ...entry, members: Array.from({ length: 5 }, (_, i) => ({ ...entry.members[0], id: 'c-' + i })) }
  const pack = factPack(many, { limit: 3 })
  assert.equal(pack.members.length, 3)
  assert.equal(pack.dropped, 2)
})

test('the prompt asks for all six movements and shows each dated line', () => {
  const pack = factPack(entry, { years: new Map([['2210.03629', 2022]]) })
  const prompt = renderFormationPrompt([pack])
  for (const field of ['initial', 'finding', 'revision', 'connection', 'critique', 'blueprint']) {
    assert.match(prompt, new RegExp(field))
  }
  assert.match(prompt, /\[c-a\] 2022/)
  assert.match(prompt, /年份未知/)
})

test('a well-formed formation passes and keeps its citations', () => {
  const pack = factPack(entry, { years: new Map() })
  const check = checkFormation(replyOf(), [pack])
  assert.equal(check.ok, true, check.errors.join('; '))
  assert.deepEqual(check.formation['ins-abc'].cites.sort(), ['c-a', 'c-b'])
  assert.equal(check.formation['ins-abc'].blueprint.length, 3)
})

test('a citation the evidence does not contain fails the batch', () => {
  const pack = factPack(entry, { years: new Map() })
  const check = checkFormation(replyOf({ finding: '某篇没给过的论文说了这件事 [c-zzz]。' }), [pack])
  assert.equal(check.ok, false)
  assert.match(check.errors.join(' '), /c-zzz/)
})

test('a finding that cites nothing is not an argument', () => {
  const pack = factPack(entry, { years: new Map() })
  const check = checkFormation(replyOf({ finding: '文献里已经有人做过类似的事。' }), [pack])
  assert.equal(check.ok, false)
  assert.match(check.errors.join(' '), /cites nothing/)
})

test('a two-line blueprint and a missing entry are both refused', () => {
  const pack = factPack(entry, { years: new Map() })
  assert.equal(checkFormation(replyOf({ blueprint: ['一步', '两步'] }), [pack]).ok, false)
  assert.equal(checkFormation(JSON.stringify({ entries: {} }), [pack]).ok, false)
  assert.equal(checkFormation('not json at all', [pack]).ok, false)
})

test('a reply wrapped in prose is still read', () => {
  const pack = factPack(entry, { years: new Map() })
  const wrapped = '好的，结果如下：\n' + replyOf() + '\n以上。'
  assert.equal(checkFormation(wrapped, [pack]).ok, true)
  assert.ok(parseFormationReply(wrapped))
})

test('a sentence cut mid-clause is widened from the snapshot, and a whole one is left alone', () => {
  const body = '<p>Prompt injection has been dubbed the #1 security risk. In this type of attack, the user injects carefully chosen strings into the data. Because LLMs scan their entire input.</p>'
  const widened = sentenceAround(body, 'user injects carefully chosen strings')
  assert.match(widened, /In this type of attack/)
  assert.match(widened, /scan their entire input/)
  assert.equal(sentenceAround(body, 'not in this page'), null)
  assert.equal(isCut('a complete sentence.'), false)
  assert.equal(isCut('Prompt injection has been dub'), true)
  assert.equal(stripTags('<b>x</b> &amp; y').includes('<b>'), false)
})

test('the member keeps its stored sentence when no snapshot can be read', () => {
  const member = { id: 'c-a', sentence: 'Prompt injection has been dub', quote: 'Prompt injection', evidenceIds: ['ev-missing'] }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-excerpt-'))
  const same = expandMember(member, { home, evidenceHashes: new Map([['ev-missing', 'deadbeef']]) })
  assert.equal(same.sentence, 'Prompt injection has been dub')
  fs.rmSync(home, { recursive: true, force: true })
})

test('the member is widened when the snapshot is there', () => {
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
  fs.rmSync(home, { recursive: true, force: true })
})
