import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { renderEntryPage } from '../../src/panel/shelf-page.js'

const here = import.meta.dirname
const page = readFileSync(join(here, '..', '..', 'src', 'panel', 'shelf-page.js'), 'utf8')

test('clicking the first step does not hide the first step', () => {
  // The rule that hides the default stage must exempt the stage that is the target,
  // or clicking "问题" leaves the card empty: both rules match, the more specific one wins.
  assert.match(page, /\.ip:has\(\.ip-stage:target\) \.ip-stage:first-of-type:not\(:target\)/)
  // The targeted stage is shown by its own rule; the default one is hidden only
  // when something else is the target.
  assert.match(page, /\.ip-stage:target \{ display: block; \}/)
})

test('every step has a way back and a way on, and they are buttons not links in prose', () => {
  assert.match(page, /class="ip-stepnav"/)
  assert.match(page, /← 上一步：/)
  assert.match(page, /下一步：/)
  // Two steps into the middle: both directions are rendered at once.
  assert.match(page, /stepNav\(\[[^\]]+\], \[[^\]]+\]\)/)
  // The first step says so instead of rendering a dead link.
  assert.match(page, /这是第一步/)
})

test('the step buttons are thumb-sized', () => {
  assert.match(page, /\.ip-stepnav a[^{]*\{[^}]*min-height: 52px/)
})

// A button that points at the hash it is already on does nothing when clicked.
// The second version shipped exactly that: every stage's "上一步" named itself.
const ENTRY = {
  id: 'ins-abc123',
  statement: 'Indirect prompt injection blurs the line between data and instructions.',
  gloss: '间接注入把数据与指令的界线抹平了。',
  kind: 'method',
  direction: 'r6-containment',
  paperCount: 1,
  members: [],
  formation: {
    summary: '摘要。',
    scene: '一个财务分析师的早晨。',
    question: '系统凭什么相信这段文本？',
    initial: '把注入当成越权指令。',
    discovery: '阅读前人论文后的发现。',
    revision: '把信任从位置挪到请求本身。',
    connection: '把这些观察接起来。',
    claim: '一条贡献。',
    critique: '最可能错在把边界当成静态的。',
    success: '支持它的结果。',
    failure: '能推翻它的结果。',
    insights: [],
    recipe: [],
    tests: [['跨入口注入对照', '三个入口各埋一条。', '说明隔离是否作用于共用通道。']],
    outputs: [],
  },
}

test('every stage steps back to the stage before it, never to itself', () => {
  const html = renderEntryPage(ENTRY)
  const ids = ['ip-s1', 'ip-s2', 'ip-s3', 'ip-s4', 'ip-s5']
  for (const [index, id] of ids.entries()) {
    const section = html.slice(html.indexOf(`<section class="ip-stage" id="${id}">`))
    const stage = section.slice(0, section.indexOf('</section>', section.indexOf('class="ip-stepnav"')))
    const prev = stage.match(/<a class="prev" href="#([^"]+)">← 上一步：([^<]+)<\/a>/)
    if (index === 0) {
      assert.equal(prev, null, 'the first stage has no stage to step back to')
      continue
    }
    assert.ok(prev, `${id} has a previous button`)
    assert.notEqual(prev[1], id, `${id}'s previous button must not point at itself`)
    assert.equal(prev[1], ids[index - 1], `${id} steps back to ${ids[index - 1]}`)
  }
})
