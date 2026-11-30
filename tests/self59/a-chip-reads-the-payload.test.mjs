// The header chip and the composer tooltip must read the payload, not the read
// state.
//
// `box` is `{loading, error, data, busy}`; the loop's answers live in
// `box.data.dispatch`. Reading `box.dispatch` there returns undefined on every
// host, which is invisible when it only feeds a tooltip: the sentence still
// renders, it just says "execution is off" on a host where execution is on, and
// the per-role model line silently disappears. So the guard is a spelling one.
//
// The chip also reaches the same route as the switches and the panel, so the
// three surfaces cannot disagree about whether the loop is on, and its tooltip
// must not name a transport this build no longer ships.
//   node tests/self59/a-chip-reads-the-payload.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { ok, done } from '../chaos/fixture.mjs'

const source = readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8')

// 1. The read state is never used as if it were the payload.
{
  assert.equal(source.includes('box.dispatch'), false, 'the panel payload is `data.dispatch`, not `box.dispatch`')
  assert.equal(source.includes('box.rsi'), false, 'same for the loop switch: `data.rsi`')
  ok('the client half reads the payload, not the read state')
}

// 2. The chip is a real seat and it reads the shared route. Seats go through
//    `seat(...)`, which builds the view inside the callback and isolates a throw
//    to that one seat: the composer switches must survive a header chip whose
//    host React is older than `useRef`.
{
  assert.match(source, /seat\(\s*'conversation\.session\.header\.utilities'/)
  assert.match(source, /id: 'dsh-loom-status'/)
  assert.match(source, /function HeaderChip\(react\)/)
  assert.match(source, /slots\.inject\(slot,/, 'every seat still reaches the host through the slot service')
  const chip = source.slice(source.indexOf('function HeaderChip(react)'))
  assert.match(chip, /fetch\(ROUTE,/, 'the chip reads the same JSON route as the switches')
  ok('the header chip is registered and reads the shared state route')
}

// 3. T3 shipped out of this build: no surface may still promise it.
{
  assert.equal(/由 T3 /.test(source), false, 'the tooltip must not name a transport that was removed')
  assert.equal(/armTransport/.test(source), false, 'nor the setting that removed it')
  ok('no client surface still promises the retired transport')
}

done()
