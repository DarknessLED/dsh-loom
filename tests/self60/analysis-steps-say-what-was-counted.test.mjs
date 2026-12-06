import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  corpusNotes,
  counterEvidence,
  deriveSteps,
  polarityOf,
  sharedTerms,
  thresholdSplit,
  weakestLink,
} from '../../src/research/analysis.js'

const claims = (rows) => rows.map((row, at) => ({ id: row.id ?? `c-${at}`, ...row }))

test('a word most of the corpus uses is not the group\'s subject', () => {
  const members = claims([
    { id: 'c-1', sentence: 'Large language models are strong at halving budgets with successive halving.' },
    { id: 'c-2', sentence: 'Large language models benefit from successive halving of the budget.' },
  ])
  // Ten paintings of the same sentence: "large" and "language" are everywhere.
  const pool = claims(
    Array.from({ length: 20 }, (_, at) => ({ id: `c-p${at}`, sentence: 'Large language models are used for everything under the sun.' })),
  )
  const withPool = sharedTerms(members, { pool: [...pool, ...members] })
  assert.ok(!withPool.some((item) => item.term === 'large'), 'boilerplate must be dropped')
  assert.ok(withPool.some((item) => item.term === 'halving'), 'the subject word must survive')
  // Without a pool there is nothing to call boilerplate, and the function says so
  // by keeping the words instead of guessing.
  assert.ok(sharedTerms(members).some((item) => item.term === 'large'))
})

test('polarity names the word that made the call', () => {
  assert.equal(polarityOf('This does not help at all.').negative, true)
  assert.equal(polarityOf('This does not help at all.').cue, 'does not')
  assert.equal(polarityOf('The method helps.').negative, false)
  assert.equal(polarityOf('However, results differ.').contrast, true)
})

test('the weakest link is a number, not a reassurance', () => {
  const members = claims([
    { id: 'c-1', sentence: 'successive halving keeps the top configurations and doubles the budget' },
    { id: 'c-2', sentence: 'successive halving keeps the top configurations and doubles the budget again' },
    { id: 'c-3', sentence: 'rainbow teaming searches for adversarial prompts with quality diversity' },
  ])
  const weakest = weakestLink(members)
  assert.equal(typeof weakest.score, 'number')
  assert.ok(weakest.score >= 0 && weakest.score <= 1)
  assert.ok(['c-1', 'c-2'].includes(weakest.fromId), 'the medoid is one of the two near-identical sentences')
  assert.equal(weakest.withId, 'c-3', 'and the weakest link is the sentence furthest from it')
})

test('a group that only exists at one threshold says so', () => {
  const tight = claims([
    { id: 'c-1', sentence: 'budget aware stopping uses successive halving to allocate compute' },
    { id: 'c-2', sentence: 'budget aware stopping uses successive halving to allocate compute well' },
  ])
  const split = thresholdSplit(tight, 0.2)
  assert.equal(split.base, 0.2)
  assert.ok(split.loose < split.base && split.tight > split.base)
  assert.equal(typeof split.survivesLoose, 'boolean')
  assert.equal(typeof split.survivesTight, 'boolean')
})

test('a counter-example is on the subject and against the group', () => {
  const entry = {
    members: claims([
      { id: 'c-1', sentence: 'successive halving saves compute on hyperparameter search', arxivId: '1111.11111' },
      { id: 'c-2', sentence: 'successive halving saves compute on hyperparameter search in practice', arxivId: '2222.22222' },
    ]),
  }
  const pool = [
    ...entry.members,
    { id: 'c-3', sentence: 'successive halving does not save compute when the ranking is noisy', arxivId: '3333.33333' },
    { id: 'c-4', sentence: 'rainbow teaming finds adversarial prompts with quality diversity', arxivId: '4444.44444' },
    { id: 'c-5', sentence: 'successive halving saves compute and is easy to implement', arxivId: '5555.55555' },
  ]
  const counter = counterEvidence(entry, pool)
  assert.equal(counter.searched, 5)
  assert.equal(counter.onSubject, 2, 'only the two outside claims that use a subject word are counted')
  assert.equal(counter.total, 1)
  assert.equal(counter.found[0].id, 'c-3')
  assert.equal(counter.agreeing, 1)
  assert.ok(counter.rule.includes('主题词'))
})

test('finding nothing is reported as a search, not as an absence', () => {
  const entry = {
    members: claims([
      { id: 'c-1', sentence: 'memory consolidation happens during sleep in agents' },
      { id: 'c-2', sentence: 'memory consolidation happens during sleep in agents too' },
    ]),
  }
  const counter = counterEvidence(entry, [...entry.members])
  assert.equal(counter.total, 0)
  assert.equal(counter.onSubject, 0)
  const step = deriveSteps(entry, { counter }).find((item) => item.title.includes('反例'))
  assert.ok(step.detail.includes('没找到'))
  assert.ok(step.detail.includes('不是「不存在」'))
})

test('every step carries a number a reader could re-derive', () => {
  const entry = {
    kind: 'method',
    members: claims([
      { id: 'c-1', sentence: 'successive halving allocates budgets across configurations', arxivId: '1111.11111' },
      { id: 'c-2', sentence: 'successive halving allocates budgets across configurations repeatedly', arxivId: '2222.22222' },
    ]),
  }
  const steps = deriveSteps(entry, { counter: counterEvidence(entry, entry.members) })
  assert.ok(steps.length >= 6)
  const text = steps.map((step) => step.detail).join(' ')
  assert.ok(/账本里有 2 条 claim/.test(text))
  assert.ok(/重合度最低的一对是 0\.\d+/.test(text))
  assert.ok(/阈值放宽到/.test(text))
  for (const step of steps) assert.ok(step.title && step.detail, 'a step without a title is not a step')
})

test('the corpus note states the margins instead of implying completeness', () => {
  const notes = corpusNotes({ directions: { a: {}, b: {} }, claims: 10, entries: 2, works: 3, unlocated: 4 })
  const text = notes.join(' ')
  assert.ok(text.includes('2 个方向') || text.includes('2 个方向的英文检索词'))
  assert.ok(text.includes('10 条 claim'))
  assert.ok(text.includes('没有定位符'))
  assert.ok(notes.some((note) => note.includes('arXiv')))
})
