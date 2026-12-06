// A page that prints its own markdown is a dump, not a page.
//
// The first shelf served `## 机制`, `**Kind.** method` and raw LaTeX under a
// heading, inside a `<pre>`. This pins the renderer and the two things that made
// the pages unreadable for a Chinese reader: headings that were English, and
// math that arrived as `n n, \eta\geq 2` because arXiv's HTML carries the
// glyphs and the LaTeX side by side.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderMarkdown } from '../../src/panel/md.js'
import { cleanMath, directionLabel, kindLabel, looksLikeFormula, renderEntryPage } from '../../src/panel/shelf-page.js'

test('a heading becomes a heading, not a line of hashes', () => {
  const html = renderMarkdown('## 机制\n\n一段话。')
  assert.match(html, /<h2>机制<\/h2>/)
  assert.ok(!html.includes('##'))
})

test('bold, code and links are rendered and nothing else is invented', () => {
  const html = renderMarkdown('**Kind.** `c-123` and [source](https://arxiv.org/abs/1)')
  assert.match(html, /<strong>Kind\.<\/strong>/)
  assert.match(html, /<code>c-123<\/code>/)
  assert.match(html, /<a href="https:\/\/arxiv\.org\/abs\/1"/)
})

test('a quote and a list keep their shape', () => {
  const html = renderMarkdown('> 一句原文\n\n- 甲\n- 乙\n\n1. 丙')
  assert.match(html, /<blockquote><p>一句原文<\/p><\/blockquote>/)
  assert.match(html, /<ul><li>甲<\/li><li>乙<\/li><\/ul>/)
  assert.match(html, /<ol><li>丙<\/li><\/ol>/)
})

test('a fenced block is code, and its contents are not interpreted', () => {
  const html = renderMarkdown('```mermaid\nflowchart LR\n  A --> B\n```')
  assert.match(html, /<pre class="code"><code>flowchart LR/)
  assert.ok(!html.includes('<strong>'))
})

test('html in the source is escaped, not executed', () => {
  const html = renderMarkdown('# <script>alert(1)</script>')
  assert.ok(!html.includes('<script>alert(1)</script>'))
  assert.ok(html.includes('&lt;script&gt;'))
})

test('the latex copy of a formula does not appear next to its glyphs', () => {
  // This is the exact shape arXiv's HTML produces, and the "乱码" a reader saw.
  const raw = 'a reduction factor η ≥ 2 \\eta\\geq 2 , and a minimum rate s s .'
  const clean = cleanMath(raw)
  assert.ok(!clean.includes('\\eta'))
  assert.ok(clean.includes('η ≥ 2'))
  assert.equal(cleanMath('The trajectory 𝐓𝐫 t − 1 = ⟨ a 1 ⟩ \\mathbf{Tr}_{t-1}'), 'The trajectory 𝐓𝐫 t − 1 = ⟨ a 1 ⟩')
})

test('a doubled variable is printed once', () => {
  assert.equal(cleanMath('the number of configurations n n , a minimum'), 'the number of configurations n, a minimum')
})

test('the chrome is Chinese and a quotation is not translated', () => {
  assert.equal(directionLabel('r3-budget-stop'), '预算与停止')
  assert.equal(directionLabel('unknown-slug'), 'unknown-slug')
  assert.equal(kindLabel('method'), '方法')
  // A quotation stays in the language it was written in: translating it would
  // make it unverifiable against the stored bytes.
  const html = renderMarkdown('> Rollout variance grows with temperature.')
  assert.ok(html.includes('Rollout variance grows with temperature.'))
})

test('a gloss is the headline and the English statement stays as the record', () => {
  // Translating the statement would make it unverifiable; leaving the page in
  // English makes it unreadable. The gloss sits above, labelled, and the
  // statement is still printed underneath it.
  const entry = { id: 'ins-x', kind: 'method', gloss: '预算按 η 的幂次往下削。', statement: 'Budget is cut by powers of eta.' }
  const html = renderEntryPage({ ...entry, members: [], paperCount: 1 })
  assert.match(html, /<h1>预算按 η 的幂次往下削。<\/h1>/)
  assert.ok(html.includes('原文：'))
  assert.ok(html.includes('Budget is cut by powers of eta.'))
})

test('an entry with no gloss does not invent one', () => {
  const html = renderEntryPage({ id: 'ins-y', kind: 'method', gloss: null, statement: 'No gloss was written.', members: [], paperCount: 1 })
  assert.match(html, /<h1>No gloss was written\.<\/h1>/)
  assert.ok(!html.includes('原文：'))
})

test('a figure is a block, because a caption has parentheses in it', () => {
  // `![caption](url)` ends at the first `)` and arXiv captions are full of
  // them, so the page printed a caption as a link to a truncated URL.
  const html = renderMarkdown(':::figure https://arxiv.org/html/2601.1v1/fig.svg | Regret (best of 4) falls fast')
  assert.match(html, /<figure class="fig"><img[^>]+src="https:\/\/arxiv\.org\/html\/2601\.1v1\/fig\.svg"/)
  assert.match(html, /<figcaption>Regret \(best of 4\) falls fast<\/figcaption>/)
})

test('citation pointers come out of a quotation, the words stay', () => {
  // `[ 82, 27, 73 ]` and `(Greshake et al., 2023)` are pointers, not claims;
  // the card links to the paper anyway.
  assert.equal(
    cleanMath('Recent advances have enabled LLM agents [ 82, 27, 73 ] to interact (Greshake et al., 2023), substantially'),
    'Recent advances have enabled LLM agents to interact, substantially',
  )
})

test('a formula that survived as glyph soup is not printed as evidence', () => {
  assert.equal(looksLikeFormula('Tr t − 1 = ( ( a 1, obs 1 ) , … , ( a t − 1, obs t − 1 ) ) = ( a { 1 } )'), true)
  assert.equal(looksLikeFormula('Every round buys one discordant pair, or it buys nothing at all.'), false)
})
