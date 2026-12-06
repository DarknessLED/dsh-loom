// A shelf only a script can open is a database with a web server in front.
//
// The three JSON answers were correct and unusable: opening `/dsh-loom/research`
// in a browser printed a wall of objects, and the entry pages the ledger can now
// produce had no address at all. This pins the page layer — that a browser gets
// HTML, that a script still gets the same JSON on the same path, and that each
// page links to the next one instead of dead-ending.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { routeResearch } from '../../src/panel/research.js'

const ROOT = mkdtempSync(join(tmpdir(), 'loom-shelf-page-'))
const BROWSER = { accept: 'text/html,application/xhtml+xml' }

mkdirSync(join(ROOT, 'research', 'out'), { recursive: true })
writeFileSync(
  join(ROOT, 'research', 'out', 'work-r3-budget-stop.json'),
  JSON.stringify({
    built: '2026-12-06',
    edges: [],
    works: [
      {
        id: '2602.00001',
        title: 'A holdout pool too small to see the drop',
        year: 2026,
        abstract: 'Nine rounds cannot detect a five point regression.',
        mechanisms: [],
      },
    ],
  }),
)
writeFileSync(
  join(ROOT, 'research', 'out', 'insights.json'),
  JSON.stringify({
    entries: [
      {
        id: 'ins-abc123',
        kind: 'anomaly',
        statement: 'The holdout pool is too small for the effect being promoted.',
        direction: 'r3-budget-stop',
        paperCount: 3,
        tensions: [],
        members: [
          { id: 'c-1', arxivId: '2602.00001', text: 'x', quote: 'q', title: 't' },
        ],
      },
    ],
  }),
)

test('a browser gets a page and a script gets the same data', () => {
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research', headers: BROWSER })
  assert.equal(html.status, 200)
  assert.match(html.headers['content-type'], /text\/html/)
  assert.ok(html.body.includes('<title>'))

  const json = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research' })
  assert.match(json.headers['content-type'], /application\/json/)
  assert.ok(Array.isArray(JSON.parse(json.body).directions))
})

test('the index has a search box that submits to the same path', () => {
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research', headers: BROWSER })
  assert.match(html.body, /<input type="search" name="q"/)
  assert.match(html.body, /action="\/dsh-loom\/research"/)
})

test('the index lists the entries and links each one', () => {
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research', headers: BROWSER })
  assert.ok(html.body.includes('/dsh-loom/research/insights/ins-abc123'))
  assert.ok(html.body.includes('anomaly'))
})

test('a search page prints the query and its hits', () => {
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research?q=holdout%20pool', headers: BROWSER })
  assert.equal(html.status, 200)
  assert.ok(html.body.includes('holdout pool'))
  assert.ok(html.body.includes('/dsh-loom/research/r3-budget-stop/2602.00001'))
})

test('an entry page exists and can be linked to', () => {
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research/insights/ins-abc123', headers: BROWSER })
  assert.equal(html.status, 200)
  assert.ok(html.body.includes('The holdout pool is too small'))
  assert.ok(html.body.includes('回索引'))
})

test('an unknown entry is a 404, not an empty page', () => {
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research/insights/ins-nope', headers: BROWSER })
  assert.equal(html.status, 404)
})

test('a direction page links to its works and its entries', () => {
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research/r3-budget-stop', headers: BROWSER })
  assert.equal(html.status, 200)
  assert.ok(html.body.includes('/dsh-loom/research/r3-budget-stop/2602.00001'))
  assert.ok(html.body.includes('/dsh-loom/research/insights/ins-abc123'))
})

test('a work page is a page, not only JSON', () => {
  // The paper itself was the one card a reader could not open: every other
  // route answered HTML and this one answered JSON.
  const html = routeResearch({ root: ROOT }, { method: 'GET', url: '/dsh-loom/research/r3-budget-stop/2602.00001', headers: BROWSER })
  assert.equal(html.status, 200)
  assert.match(html.headers['content-type'], /text\/html/)
  assert.ok(html.body.includes('arXiv:2602.00001'))
})

test('every page escapes what it prints', () => {
  // A title from a paper is untrusted text on a host that shares an origin with
  // the panel; a `<script>` in a title must read as text.
  const dir = mkdtempSync(join(tmpdir(), 'loom-shelf-esc-'))
  mkdirSync(join(dir, 'research', 'out'), { recursive: true })
  writeFileSync(
    join(dir, 'research', 'out', 'work-x.json'),
    JSON.stringify({ works: [{ id: '2602.00002', title: '<script>alert(1)</script>', year: 2026, abstract: '', mechanisms: [] }] }),
  )
  const html = routeResearch({ root: dir }, { method: 'GET', url: '/dsh-loom/research/x', headers: BROWSER })
  assert.ok(!html.body.includes('<script>alert(1)</script>'))
  assert.ok(html.body.includes('&lt;script&gt;'))
  rmSync(dir, { recursive: true, force: true })
})

test('a page with no library is still a page', () => {
  const empty = mkdtempSync(join(tmpdir(), 'loom-shelf-empty-'))
  const html = routeResearch({ root: empty }, { method: 'GET', url: '/dsh-loom/research', headers: BROWSER })
  assert.equal(html.status, 200)
  assert.ok(html.body.includes('还没有构建任何方向'))
  rmSync(empty, { recursive: true, force: true })
})

process.on('exit', () => {
  try {
    rmSync(ROOT, { recursive: true, force: true })
  } catch {}
})
