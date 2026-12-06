// An insight is only worth printing if it stands on a sentence that exists.
//
// The failure mode this is written against is the one our own research leg has
// already produced: a paragraph that reads like a finding, cites a paper, and
// cites a phrase that paper does not contain. The ledger catches that for
// claims; this catches it for the layer above, where a model writes prose about
// a thread and is free to paraphrase the evidence away.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  INSIGHT_INSTRUCTIONS,
  checkInsights,
  claimIndex,
  renderPrompt,
  threadPack,
} from '../../src/research/insight-file.js'

const HOME = mkdtempSync(join(tmpdir(), 'loom-insight-file-'))

function ledger(rows) {
  const dir = join(HOME, 'research', 'ledger')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'claims.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  return dir
}

const CLAIMS = [
  {
    id: 'c-aaa',
    text: 'Paper X — §4 Results: Rollout variance grows with temperature across six configurations.',
    quotes: ['Rollout variance grows with temperature across six configurations'],
    evidenceIds: ['ev-a'],
    arxivId: '2602.07150',
    sentence: 'Rollout variance grows with temperature across six configurations.',
    locator: '§4 Results',
  },
  {
    id: 'c-bbb',
    text: 'Paper Y — §2 Method: The scorer keeps a paired history so one lucky run cannot commit.',
    quotes: ['The scorer keeps a paired history so one lucky run cannot commit'],
    evidenceIds: ['ev-b'],
    arxivId: '2602.00002',
    sentence: 'The scorer keeps a paired history so one lucky run cannot commit.',
    locator: '§2 Method',
  },
  {
    id: 'c-ccc',
    text: 'Paper Z — §5 Discussion: A fixed holdout pool of nine rounds cannot see a five point drop.',
    quotes: ['A fixed holdout pool of nine rounds cannot see a five point drop'],
    evidenceIds: ['ev-c'],
    arxivId: '2602.00003',
    sentence: 'A fixed holdout pool of nine rounds cannot see a five point drop.',
    locator: '§5 Discussion',
  },
]

function good(over = {}) {
  return {
    id: 'ins-1',
    statement: 'At this scale the measurement noise dominates the effect being promoted.',
    kind: 'anomaly',
    evidence: [
      { claimId: 'c-aaa', quote: 'Rollout variance grows with temperature across six configurations' },
      { claimId: 'c-bbb', quote: 'The scorer keeps a paired history so one lucky run cannot commit' },
      { claimId: 'c-ccc', quote: 'A fixed holdout pool of nine rounds cannot see a five point drop' },
    ],
    counter_evidence: [{ searched: false, why: 'the thread had three claims and no contradicting row' }],
    scope: ['Only for scorers whose rounds share a task distribution.'],
    rules_out: ['Comparing single runs across temperatures.'],
    turns_on: 'A run at temperature zero reproducing the same spread.',
    ...over,
  }
}

test('a well-formed insight passes and reports itself counted', () => {
  ledger(CLAIMS)
  const report = checkInsights([good()], { claims: claimIndex(HOME) })
  assert.deepEqual(report.problems, [])
  assert.equal(report.ok, true)
  assert.equal(report.insights, 1)
})

test('a quote that is not in the claim is refused', () => {
  // The one failure the whole layer exists to stop: a paraphrase presented as
  // the paper's words.
  ledger(CLAIMS)
  const insight = good()
  insight.evidence[0].quote = 'Variance is mostly caused by temperature, as everyone knows'
  const report = checkInsights([insight], { claims: claimIndex(HOME) })
  assert.equal(report.ok, false)
  assert.ok(report.problems.some((p) => /not in that claim's stored bytes/.test(p)))
})

test('an invented claim id is refused', () => {
  ledger(CLAIMS)
  const insight = good()
  insight.evidence[2].claimId = 'c-zzz'
  const report = checkInsights([insight], { claims: claimIndex(HOME) })
  assert.ok(report.problems.some((p) => /not in the ledger/.test(p)))
})

test('two evidence rows are not three', () => {
  ledger(CLAIMS)
  const insight = good({ evidence: good().evidence.slice(0, 2) })
  const report = checkInsights([insight], { claims: claimIndex(HOME) })
  assert.ok(report.problems.some((p) => /three are required/.test(p)))
})

test('counter-evidence cannot be silently empty', () => {
  // An empty list is a claim that a search happened and found nothing; the
  // model has to say that, not leave the field blank. A missing field and an
  // empty field are the same silence and get the same answer.
  ledger(CLAIMS)
  const empty = good({ counter_evidence: [] })
  assert.ok(checkInsights([empty], { claims: claimIndex(HOME) }).problems.some((p) => /is empty/.test(p)))
  const missing = good({ counter_evidence: undefined })
  assert.ok(checkInsights([missing], { claims: claimIndex(HOME) }).problems.some((p) => /must be a list/.test(p)))
  const skipped = good({ counter_evidence: [{ searched: false, why: 'no contradicting row in this thread' }] })
  assert.deepEqual(checkInsights([skipped], { claims: claimIndex(HOME) }).problems, [])
})

test('an id is derived when the model does not give one, and stays stable', () => {
  ledger(CLAIMS)
  const bare = good({ id: undefined })
  const first = checkInsights([bare], { claims: claimIndex(HOME) })
  assert.equal(first.ok, true)
  assert.match(first.ids[0], /^ins-[0-9a-f]+$/)
  const again = checkInsights([{ ...bare, statement: 'A different sentence, same evidence.' }], { claims: claimIndex(HOME) })
  assert.equal(again.ids[0], first.ids[0])
})

test('scope written as one sentence is accepted', () => {
  ledger(CLAIMS)
  const insight = good({ scope: 'Only for scorers whose rounds share a task distribution.' })
  assert.deepEqual(checkInsights([insight], { claims: claimIndex(HOME) }).problems, [])
})

test('a counter-evidence row is checked the same way as evidence', () => {
  ledger(CLAIMS)
  const insight = good({ counter_evidence: [{ claimId: 'c-ccc', quote: 'holdout pools are usually large enough' }] })
  const report = checkInsights([insight], { claims: claimIndex(HOME) })
  assert.ok(report.problems.some((p) => /counter-evidence quote for c-ccc does not match/.test(p)))
})

test('an insight with no failure condition is refused', () => {
  ledger(CLAIMS)
  const insight = good({ turns_on: '   ' })
  assert.ok(checkInsights([insight], { claims: claimIndex(HOME) }).problems.some((p) => /slogan/.test(p)))
})

test('an insight with no scope is refused', () => {
  ledger(CLAIMS)
  const insight = good({ scope: [] })
  assert.ok(checkInsights([insight], { claims: claimIndex(HOME) }).problems.some((p) => /scope/.test(p)))
})

test('an empty file is only accepted when it says so', () => {
  const report = checkInsights([], { claims: claimIndex(HOME) })
  assert.equal(report.ok, false)
  assert.ok(report.problems.some((p) => /no insights/.test(p)))
})

test('every problem is reported, not just the first', () => {
  ledger(CLAIMS)
  const insight = good({ kind: 'vibes', scope: [], turns_on: '' })
  const report = checkInsights([insight], { claims: claimIndex(HOME) })
  assert.ok(report.problems.length >= 3)
})

test('the thread pack carries only the fields a model may cite', () => {
  ledger(CLAIMS)
  const pack = threadPack({ direction: 'r2-score-noise', claims: CLAIMS, maxClaims: 2 })
  assert.equal(pack.claims.length, 2)
  assert.equal(pack.truncated, true)
  assert.equal(pack.total, 3)
  assert.ok(pack.claims.every((c) => typeof c.claimId === 'string' && typeof c.quote === 'string'))
  // No abstract, no full text: the model sees the verified quote, so it cannot
  // reason from material the ledger never checked.
  assert.ok(pack.claims.every((c) => !('abstract' in c) && !('text' in c && c.text.length > 400)))
})

test('the prompt asks for the three kinds and for the counter-evidence', () => {
  assert.ok(INSIGHT_INSTRUCTIONS.includes('method'))
  assert.ok(INSIGHT_INSTRUCTIONS.includes('taste'))
  assert.ok(INSIGHT_INSTRUCTIONS.includes('anomaly'))
  assert.ok(/counter_evidence/.test(INSIGHT_INSTRUCTIONS))
  const prompt = renderPrompt(threadPack({ direction: 'r1', claims: CLAIMS }))
  assert.ok(prompt.includes('"claimId"'))
  assert.ok(prompt.trim().endsWith('}'))
})

process.on('exit', () => {
  try {
    rmSync(HOME, { recursive: true, force: true })
  } catch {}
})
