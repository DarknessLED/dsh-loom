import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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
  assert.match(page, /\.ip-stepnav a[^{]*\{[^}]*min-height: 44px/)
})
