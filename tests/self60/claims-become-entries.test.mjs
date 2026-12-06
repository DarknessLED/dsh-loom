// The ledger is honest and unusable: 1,987 verified rows, no page a person can
// read. This spec pins the one thing that closes the gap without inventing a
// single sentence — rows merged into entries whose statement is a member's own
// words and whose count can be unpacked into checkable rows.
//
// The failure this is written against: a library that answers "what does the
// field believe about noise?" with twelve screens of publication-ordered claims
// and no way to tell a landmark from a footnote.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  arxivOf,
  buildInsights,
  claimRecords,
  clusterClaims,
  kindOf,
  renderEntryMarkdown,
  termsOf,
} from '../../src/research/insights.js'

const ROOT = mkdtempSync(join(tmpdir(), 'loom-insights-'))

function ledger(claimRows, evidenceRows) {
  const dir = join(ROOT, 'research', 'ledger')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'claims.jsonl'), claimRows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  writeFileSync(join(dir, 'index.jsonl'), evidenceRows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  return dir
}

function claim(id, text, evidenceIds, quotes = []) {
  return { id, text, evidenceIds, quotes, registeredAt: 1795285419023 }
}

function ev(id, origin, title = 'A paper') {
  return { id, hash: 'x', title, origin, capturedAt: 1795285372143, bytes: 100 }
}

test('a claim joins the paper its evidence came from', () => {
  ledger(
    [claim('c-1', 'Rollout variance grows with temperature.', ['ev-a'])],
    [ev('ev-a', 'https://arxiv.org/html/2602.07150v3')],
  )
  const rows = claimRecords({ home: ROOT })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].arxivId, '2602.07150')
  assert.equal(rows[0].title, 'A paper')
})

test('a claim with no traceable paper is kept, not deleted', () => {
  // Dropping the hardest rows to verify would raise the apparent quality of the
  // corpus by deleting exactly the evidence a reader should see is weak.
  ledger(
    [claim('c-1', 'Something was true once.', ['ev-b']), claim('c-2', 'Noise is real.', ['ev-a'])],
    [ev('ev-a', 'https://arxiv.org/html/2602.07150v1'), ev('ev-b', 'https://example.com/blog')],
  )
  const rows = claimRecords({ home: ROOT })
  assert.equal(rows.length, 2)
  assert.equal(rows.find((r) => r.id === 'c-1').arxivId, null)
})

test('near-duplicate claims become one entry whose statement is verbatim', () => {
  const a = 'Rollout variance grows with temperature in agentic evals.'
  const b = 'Rollout variance grows with sampling temperature in agentic evaluations.'
  const c = 'Rollout variance grows with temperature across six configurations.'
  const entries = clusterClaims([
    claim('c-1', a, ['ev-a'], ['rollout variance grows with temperature']),
    claim('c-2', b, ['ev-b'], ['variance grows with sampling temperature']),
    claim('c-3', c, ['ev-c'], ['across six configurations']),
  ])
  assert.equal(entries.length, 1)
  const entry = entries[0]
  assert.equal(entry.members.length, 3)
  // The statement is one member's sentence, copied — not a sentence written
  // over the members, which would be the only text nobody could check.
  assert.ok([a, b, c].includes(entry.statement))
  for (const m of entry.members) assert.ok(m.quote)
})

test('claims that share only stopwords do not become one entry', () => {
  const entries = clusterClaims([
    claim('c-1', 'The model uses the task to show results.', ['ev-a']),
    claim('c-2', 'The agent uses the tasks to show results.', ['ev-b']),
  ])
  assert.deepEqual(entries, [])
})

test('the same ledger produces the same entries twice', () => {
  const rows = [
    claim('c-2', 'Holdout pools are too small to detect a five point drop.', ['ev-a']),
    claim('c-1', 'Holdout pools are too small to detect a five point regression.', ['ev-b']),
  ]
  ledger(rows, [ev('ev-a', 'https://arxiv.org/html/2602.00001v1'), ev('ev-b', 'https://arxiv.org/html/2602.00002v1')])
  const once = JSON.stringify(buildInsights({ home: ROOT }).entries)
  const twice = JSON.stringify(buildInsights({ home: ROOT }).entries)
  assert.equal(once, twice)
})

test('the paper count is papers, not members', () => {
  // Two claims from one paper must not read as two independent confirmations.
  const entries = clusterClaims([
    { ...claim('c-1', 'Screening halves cost in agentic evals.', ['ev-a']), arxivId: '2602.00001' },
    { ...claim('c-2', 'Screening halves the cost of agentic evaluations.', ['ev-a']), arxivId: '2602.00001' },
  ])
  assert.equal(entries.length, 1)
  assert.equal(entries[0].members.length, 2)
  assert.equal(entries[0].paperCount, 1)
})

test('an entry page carries the quotation, the members and the count', () => {
  const [entry] = clusterClaims([
    { ...claim('c-1', 'Screening halves cost in agentic evals.', ['ev-a'], ['screening halves cost']), arxivId: '2602.00001' },
    { ...claim('c-2', 'Screening halves the cost of agentic evaluations.', ['ev-b'], ['halves the cost']), arxivId: '2602.00002' },
  ])
  const page = renderEntryMarkdown(entry)
  assert.ok(page.includes(entry.statement))
  assert.ok(page.includes('screening halves cost'))
  assert.ok(page.includes('**Papers.** 2'))
  assert.ok(page.includes('c-1') && page.includes('c-2'))
  // A page that claims to summarise would be claiming text nobody verified.
  assert.ok(!/summary/i.test(page))
})

test('the kind is read off the claim and printed, not used to hide it', () => {
  assert.equal(kindOf('Retrieval does not help when the answer is in the prompt.'), 'taste')
  assert.equal(kindOf('Two studies disagree about the sign of the effect.'), 'anomaly')
  assert.equal(kindOf('Screening halves the cost of an evaluation.'), 'method')
})

test('a claim from a paper in no direction is counted, not clustered', () => {
  const home = mkdtempSync(join(tmpdir(), 'loom-insights-other-'))
  const dir = join(home, 'research', 'ledger')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'claims.jsonl'),
    [
      claim('c-1', 'Kernel density estimates are too smooth at the boundary.', ['ev-a']),
      claim('c-2', 'Kernel density estimates are too smooth near the boundary.', ['ev-b']),
    ].map((r) => JSON.stringify(r)).join('\n') + '\n',
  )
  writeFileSync(
    join(dir, 'index.jsonl'),
    [ev('ev-a', 'https://arxiv.org/html/2602.00001v1'), ev('ev-b', 'https://arxiv.org/html/2602.00002v1')]
      .map((r) => JSON.stringify(r)).join('\n') + '\n',
  )
  // The first version of this test asserted the opposite: unassigned claims
  // were pooled into an "other" direction and formed entries. That produced
  // entries titled "large language models are powerful" — the corpus describing
  // itself instead of a paper's finding — so they are counted out loud and kept
  // out of the entry layer. Losing them silently would be worse; hence `unassigned`.
  const built = buildInsights({ home, directions: {} })
  assert.equal(built.claims, 2)
  assert.equal(built.entries.length, 0)
  assert.equal(built.unassigned, 2)
})

test('one corrupt ledger line does not hide the rest', () => {
  const home = mkdtempSync(join(tmpdir(), 'loom-insights-corrupt-'))
  const dir = join(home, 'research', 'ledger')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'claims.jsonl'),
    `${JSON.stringify(claim('c-1', 'Holdout pools are small.', ['ev-a']))}\n{not json\n${JSON.stringify(
      claim('c-2', 'Holdout pools are small indeed.', ['ev-b']),
    )}\n`,
  )
  writeFileSync(join(dir, 'index.jsonl'), [ev('ev-a', 'https://arxiv.org/html/2602.00001v1')].map((r) => JSON.stringify(r)).join('\n'))
  const rows = claimRecords({ home })
  assert.equal(rows.length, 2)
})

test('an arxiv id is read out of abs, html and pdf urls', () => {
  assert.equal(arxivOf('https://arxiv.org/abs/2402.03300'), '2402.03300')
  assert.equal(arxivOf('https://arxiv.org/html/2402.03300v3'), '2402.03300')
  assert.equal(arxivOf('https://arxiv.org/pdf/2402.03300.pdf'), '2402.03300')
  assert.equal(arxivOf('https://example.com/x'), null)
})

test('numbers in a claim are findable', () => {
  // "363 machine translation systems" loses its one distinguishing token if
  // four letters is the floor.
  assert.ok(termsOf('363 machine translation systems').has('363'))
  assert.ok(!termsOf('the model uses the task').size)
})

process.on('exit', () => {
  try {
    rmSync(ROOT, { recursive: true, force: true })
  } catch {}
})
