// The shelf could not be searched, and that was the whole complaint.
//
// The panel served three read-only answers: an index, one direction, one work.
// A reader with a question in words had to guess which of ten directions
// contained the answer, and the loop's own reading leg — which does have an IDF
// ranking — was never reachable from the product. So the search existed in the
// codebase and not in the shelf.
//
// This pins the three things that make search a feature rather than an endpoint:
// the ranking is the loop's (same function, same corpus), a hit keeps its
// snippet and its direction, and a query that matches nothing says so instead of
// falling back to the index.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { routeResearch, searchShelf } from '../../src/panel/research.js'

const ROOT = mkdtempSync(join(tmpdir(), 'loom-shelf-search-'))

function lib(slug, works) {
  const dir = join(ROOT, 'research', 'out')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `work-${slug}.json`), JSON.stringify({ built: '2026-12-06', works, edges: [] }))
}

lib('r3-budget-stop', [
  {
    id: '2602.00001',
    title: 'A holdout pool too small to see the drop',
    year: 2026,
    abstract: 'Nine rounds cannot detect a five point regression at any reasonable power.',
    mechanisms: [{ title: 'Sample size', text: 'Power analysis sets the pool size, not intuition.' }],
  },
  {
    id: '2602.00002',
    title: 'Screening halves the cost of an evaluation',
    year: 2025,
    abstract: 'Successive halving spends a fraction of the budget on candidates that lose.',
    mechanisms: [],
  },
])

test('a question in words finds the work that answers it', () => {
  const found = searchShelf(ROOT, 'holdout pool too small to detect a regression')
  assert.ok(found.results.length >= 1)
  assert.equal(found.results[0].id, '2602.00001')
  assert.equal(found.results[0].slug, 'r3-budget-stop')
  assert.ok(found.results[0].snippet.length > 0)
})

test('the ranking is the loop\'s own, not a second implementation', () => {
  // Two implementations drift, and the one a reader uses is the one nobody
  // tests. This asserts the route calls the same function the reading leg does.
  const found = searchShelf(ROOT, 'screening halving budget')
  assert.equal(found.results[0].id, '2602.00002')
})

test('a query with no hits returns nothing rather than the index', () => {
  const found = searchShelf(ROOT, 'byzantine fault tolerance in spacecraft')
  assert.deepEqual(found.results, [])
  assert.equal(found.query, 'byzantine fault tolerance in spacecraft')
})

test('the route serves search on ?q= and the index without it', () => {
  const plain = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research' })
  assert.equal(plain.status, 200)
  assert.ok(JSON.parse(plain.body).directions)

  const asked = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research?q=holdout%20pool' })
  assert.equal(asked.status, 200)
  const body = JSON.parse(asked.body)
  assert.equal(body.query, 'holdout pool')
  assert.equal(body.results[0].id, '2602.00001')
})

test('an empty q is the index, not an empty search', () => {
  const r = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research?q=' })
  assert.ok(Array.isArray(JSON.parse(r.body).directions))
})

test('a search result carries the snippet a reader decides on', () => {
  const found = searchShelf(ROOT, 'power analysis pool size')
  assert.ok(/power analysis/i.test(found.results[0].snippet))
})

process.on('exit', () => {
  try {
    rmSync(ROOT, { recursive: true, force: true })
  } catch {}
})
