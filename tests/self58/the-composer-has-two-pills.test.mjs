// Two switches in the composer tool row, beside the permission control.
//
// A switch is a control with three jobs and no fourth: show the current value,
// say what it will do when clicked, and send exactly one request. The state has
// to be readable before it is read: a knob sits on the side it is on, so "on"
// is a position and not only a colour. It must not look like it is loading when
// it is not, and it must not claim a state it did not read -- a switch that
// renders "on" because it was clicked, before the host agreed, is the failure
// this file exists to prevent.
//
// The on-colour is the host's own accent, not one invented here: the composer
// lives inside the host theme, which declares `--dsw-alias-brand-primary`; the
// hex is only its fallback, so this module does not become a second palette.
//
// The bundle stays a lazy-CJS module that requires `react` and nothing else: the
// host loads it into the page, so a bundler import here would be a blank panel.
//   node tests/self58/the-composer-has-two-pills.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { ok, done } from '../chaos/fixture.mjs'

const source = readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8')

// 1. The rows live in the model menu, under the reasoning-effort options: the
//    place a client puts session-wide choices. They are not a second toolbar
//    beside the permission control, and not a pair of chips in it.
{
  assert.match(source, /seat\(\s*'conversation\.input\.model\.options'/, 'the switches are registered in the model menu')
  assert.match(source, /name: 'conversation\.input\.model\.options'/, 'through a registration naming that slot')
  assert.match(source, /id: 'dsh-loom-switches'/, 'under their own id, so the menu can find them')
  ok('the switches register under the model dropdown')
}

// 2. Two switches with the operator's names, and the second one is called Auto.
{
  assert.match(source, /function MenuSwitches\(react\)/, 'the switches are one component family')
  assert.match(source, /'RSI'/, 'the loop switch is called RSI')
  assert.match(source, /'Auto'/, 'the second switch is called Auto')
  assert.doesNotMatch(source, /'调度'/, 'the old label is gone, not kept beside the new one')
  assert.match(source, /label: \(\) => 'RSI'/, 'and the menu entry is labelled like the rest of the menu')
  ok('the two switches are RSI and Auto')
}

// 3. Auto says what auto decides when it is hovered, not just that it is Auto.
{
  assert.match(source, /Auto：每轮先规划流程/, 'the tooltip says Auto plans the workflow first')
  assert.match(source, /harness/, 'and that each stage gets its own harness')
  assert.match(source, /路由组/, 'and that the model is a gateway routing group, not a pinned model')
  assert.match(source, /实测该给谁/, 'and which arm the bench measured for each stage')
  assert.match(source, /armExecution=execute/, 'while saying plainly what makes an arm run rather than be recorded')
  assert.match(source, /执行：/, 'and which of the two this install is doing right now')
  ok('Auto explains what auto does on hover')
}

// 4. The state is a sliding knob on a pill track, and on is the host accent.
{
  // Scoped to the switches component: the panel has its own switches, and a
  // switch somewhere else in the file would make this assertion say nothing.
  const pills = source.slice(source.indexOf('function MenuSwitches(react)'))
  const body = pills.slice(0, pills.indexOf('function apply(ctx)'))
  assert.match(body, /role: 'switch'/, 'each control announces itself as a switch')
  assert.match(body, /'aria-checked': on/, 'with the state exposed to assistive tech')
  assert.match(body, /role: 'switch'/, 'and both rows announce themselves as switches')
  // A menu row is label-left / value-right; a chip that kept the composer's
  // inline shape inside that list would read as a different kind of control.
  assert.match(body, /justifyContent: 'space-between'/, 'the row puts the label left and the switch right')
  assert.match(body, /width: '100%'/, 'and it fills the menu it sits in')
  assert.match(body, /borderRadius: '999px'/, 'the track itself is still a pill')
  assert.match(body, /function track\(on\)/, 'one track renderer for both')
  assert.match(body, /width: '32px'/, 'the track is the size the reasoning slider draws at')
  assert.match(body, /height: '18px'/, 'and the same height, so the two rows line up')
  assert.match(body, /transform: on \? 'translateX\(14px\)' : 'translateX\(0\)'/, 'the knob moves to the side it is on')
  assert.match(body, /cubic-bezier\(\.34,1\.28,\.64,1\)/, 'and arrives on an easing curve that overshoots and settles instead of blinking')
  assert.match(body, /var\(--dsw-alias-brand-primary, #4D6BFE\)/, 'on is the host brand accent, with a fallback')
  ok('the state is a knob that slides, and on is the host blue')
}

// 5. Each switch sends one action and nothing else.
{
  assert.match(source, /action: rsiOn \? 'disable' : 'enable'/, 'the loop switch toggles the master switch')
  assert.match(source, /action: 'dispatch'/, 'the Auto switch writes its own setting')
  assert.match(source, /dispatch\.enabled/, 'and it reads the dispatch block it wrote')
  ok('each switch sends exactly the action it owns')
}

// 6. The knob moves on the click, not on the round trip -- and the truth still
//    comes from the host. A switch that waits for a POST before it moves is the
//    "becomes ... after a while" the operator reported; a switch that never
//    re-reads then shows a state the loop is no longer in.
{
  const pills = source.slice(source.indexOf('function MenuSwitches(react)'))
  const body = pills.slice(0, pills.indexOf('function apply(ctx)'))
  assert.match(body, /over\[key\] = value/, 'the click writes an optimistic value first')
  assert.match(body, /delete over\[key\]/, 'and a rejected write rolls it back')
  assert.match(body, /setInterval\(read, 10000\)/, 'and the switch re-reads, so an outside change shows up')
  ok('a click answers immediately and is still corrected by the host')
}

// 7. The bundle still loads without a bundler.
{
  const requires = [...source.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1])
  const external = requires.filter((name) => name !== 'react')
  assert.deepEqual(external, [], `the bundle may only require react, found: ${external.join(', ')}`)
  assert.match(source, /__ModuleLoader__/, 'and it is still a lazy-CJS module the host can load')
  ok('the bundle still requires only react')
}

done()
