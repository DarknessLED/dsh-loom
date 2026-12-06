// The shelf's pages are served by the running host under a relative path, but
// the only address a reader ever saw was the one typed into a browser tab --
// `http://127.0.0.1:<port>/dsh-loom/research`. The desktop host launches the
// web server with `--port 0`, so that number changes at every restart and the
// typed address dies with it. Nothing in the panel pointed at the pages, so
// there was no door that survived a restart.
//
// Required:
//   - the panel's research section carries a link to the entry index
//     (`/dsh-loom/research/insights`), relative, so it works on whatever port
//     the window is on;
//   - the header chip's dropdown carries the same link beside "完整面板";
//   - no client code hard-codes a host or port.
//   node tests/self60/the-shelf-is-one-click-from-the-panel.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { loadPanel, fakeReact } from '../ui/harness.mjs'

let pass = 0
const ok = (name) => {
  pass += 1
  console.log(`ok ${pass} - ${name}`)
}

const source = readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8')
const panel = await loadPanel()

/** Every anchor href in a rendered tree. */
function hrefsOf(node, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) hrefsOf(child, out)
    return out
  }
  if (node.type === 'a' && node.props && typeof node.props.href === 'string') out.push(node.props.href)
  hrefsOf(node.children, out)
  return out
}

/** The concatenated text of a rendered tree. */
function textOf(node, out = []) {
  if (node == null) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) textOf(child, out)
    return out
  }
  if (typeof node === 'object') textOf(node.children, out)
  return out
}

// 1. The research section renders a real door, relative, named after what the
//    page holds. A shelf that is empty still gets the sentence; the door is for
//    the state that has something behind it.
{
  const ResearchSection = panel.Research(fakeReact)
  assert.equal(typeof ResearchSection, 'function', 'the research section is exported for this spec')
  const tree = ResearchSection({
    shelf: {
      loading: false,
      error: null,
      directions: [{ slug: 'r1-verifier', name: 'R1', works: 16, summaries: 16, figures: 15 }],
      total: { works: 153, figures: 146 },
      open: null,
    },
  })
  const hrefs = hrefsOf(tree)
  assert.ok(
    hrefs.includes('/dsh-loom/research/insights'),
    'the section links to the entry index, got: ' + JSON.stringify(hrefs),
  )
  for (const href of hrefs) {
    assert.match(href, /^\//, 'every shelf href is relative, so it never carries a port: ' + href)
  }
  const text = textOf(tree).join(' ')
  assert.match(text, /灵感卡片/, 'the door is labelled by what a reader wants, not by its route')
  ok('the research section links to the entry index by a relative path')
}

// 2. The header chip is the seat a reader meets first; it must not send them to
//    the board and stop there. The link is its own keyed node so the two doors
//    render side by side rather than one swallowing the other.
{
  const chip = source.slice(source.indexOf('function HeaderChip(react)'))
  assert.match(chip, /href: '\/dsh-loom\/research\/insights'/, 'the chip links to the entry index too')
  assert.match(chip, /key: 'cards'/, 'the link is its own node in the dropdown')
  assert.match(source, /key: 'board'/, 'the existing board door is still there')
  ok('the header chip offers the same door beside the board')
}

// 3. A port in the source is a link that dies at the next restart. There is
//    exactly one correct host: the one serving the page. (The magpie gateway is
//    printed as a label, not linked, so only hrefs are checked.)
{
  assert.equal(
    /href:\s*'https?:\/\/(127\.0\.0\.1|localhost)/.test(source),
    false,
    'no seat links to a hard-coded local port',
  )
  assert.equal(/fetch\('https?:\/\/(127\.0\.0\.1|localhost)/.test(source), false, 'nor fetches one')
  const relative = source.match(/\/dsh-loom\/research\/insights/g) || []
  assert.ok(relative.length >= 2, 'both seats link to the entries, got ' + relative.length)
  ok('no client surface hard-codes the port')
}

console.log(`\n${pass}/3 passed`)
