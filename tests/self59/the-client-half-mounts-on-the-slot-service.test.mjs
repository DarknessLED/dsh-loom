// The client half is only a client half if it reaches the slot service.
//
// A dynamic Client half runs inside the host's loader: `apply` returns, the page
// shows nothing, and no error appears anywhere the operator can see. The bug
// this file exists to prevent was exactly that shape and stayed invisible for
// days -- `slots.inject(slot, function* () { yield slots.register(...) })`
// returns a generator, which is the Cordis *effect* form and not a
// `SlotInjectionEffect`, so the service accepted the call, ignored the iterator,
// and every seat stayed empty while the bundle kept logging that it registered.
//
// So this spec mounts the real bundle the way the page does: a lazy-CJS factory
// materialized with a `require` shim, `apply` called with a context whose only
// service is the slot service, and the registrations counted. A generator
// callback is also exercised, because "it returned without throwing" must not be
// mistaken for "it registered".
//   node tests/self59/the-client-half-mounts-on-the-slot-service.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

import { ok, done } from '../chaos/fixture.mjs'

const source = readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8')

const react = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  Fragment: 'Fragment',
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useSyncExternalStore: (_subscribe, get) => get(),
}

/** A slot service that records registrations and treats a generator like the host: not an effect. */
function slotService() {
  const seats = []
  const service = {
    seats,
    register(spec, render) {
      seats.push({ name: spec?.name ?? null, id: spec?.id ?? spec?.key ?? null, render })
      return () => {}
    },
    inject(key, callback) {
      if (key === 'generator probe') {
        const returned = callback()
        // A generator is iterable but is not a SlotInjectionEffect: the host
        // ignores it, so nothing it would have yielded can be counted.
        assert.equal(typeof returned?.[Symbol.iterator], 'function', 'the probe really returns an iterator')
        assert.equal(typeof returned?.then, 'undefined', 'and it is not a promise either')
        return () => {}
      }
      const returned = callback()
      assert.notEqual(typeof returned?.[Symbol.iterator], 'function', `the ${key} callback returns an effect, not an iterator`)
      return () => {}
    },
  }
  return service
}

function mount(transform = (text) => text, reactImpl = react) {
  let record = null
  const service = slotService()
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (registration) => (record = registration) },
      addEventListener: () => {},
      location: { href: 'http://127.0.0.1/' },
      setTimeout: (fn) => setTimeout(fn, 0),
      clearTimeout: () => {},
      fetch: async () => ({ ok: true, json: async () => ({}) }),
    },
    document: {
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
      head: { appendChild() {} },
      querySelector: () => null,
      addEventListener: () => {},
      documentElement: { style: { setProperty() {} } },
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  }
  sandbox.globalThis = sandbox
  sandbox.window.document = sandbox.document
  vm.runInNewContext(transform(source), sandbox, { filename: 'client/index.js' })
  assert.ok(record, 'the bundle registers a lazy-CJS module')
  const exports = record.factory((name) => {
    if (name === 'react') return reactImpl
    throw new Error(`the client half must not require ${name}`)
  })
  assert.equal(typeof exports.apply, 'function', 'the module exports apply')
  exports.apply({ slots: service })
  return { service, seats: service.seats }
}

// 1. The real bundle mounts all four seats the operator asked for: the two
//    switches in the composer row, the panel, the sidebar entry, and the chip in
//    the session header.
{
  const { seats } = mount()
  const names = seats.map((seat) => seat.name)
  assert.deepEqual(
    names,
    ['conversation.input.model.options', 'conversation.view', 'main', 'conversation.session.header.utilities', 'sidebar.panellist'],
    'five seats, in the order they are declared',
  )
  assert.equal(seats[0].id, 'dsh-loom-switches', 'the model-menu seat is the two switches')
  assert.equal(seats[1].id, 'dsh-loom-auto', 'the conversation tab is the Auto view')
  assert.equal(seats[2].id, 'dsh-loom', 'the main seat is the RSI panel')
  assert.equal(seats[3].id, 'dsh-loom-status', 'the header seat is the loop chip')
  assert.equal(seats[4].id, 'dsh-loom', 'the sidebar seat is the RSI panel entry')
  ok('the client half mounts the switches, the view, the panel, the header chip and the sidebar entry')
}

// 2. The bundle still requires nothing but react: the host loads it into a page,
//    so an import of a bundler package would be a blank panel, not an error.
{
  const { seats } = mount()
  assert.equal(seats.length, 5)
  ok('the bundle stays a lazy-CJS module over react alone')
}

// 3. The generator form is exercised as the failure it was: it returns without
//    throwing and registers nothing. A spec that only asserted "apply did not
//    throw" would have passed on the broken bundle.
{
  const service = slotService()
  let threw = false
  try {
    service.inject('generator probe', function* () {
      yield service.register({ name: 'conversation.input.model.options', id: 'never' }, () => null)
    })
  } catch {
    threw = true
  }
  assert.equal(threw, false, 'the broken form does not throw -- that is why it looked fine')
  assert.equal(service.seats.length, 0, 'and it registers nothing')
  ok('a generator callback returns without throwing and registers nothing')
}

// 4. One broken view costs one seat's *output*, not the other three. This is the
//    shape that hid the empty page for days: every view was built up front, so a
//    host React without `useRef` unmounted the composer switches too, and the
//    only trace was a single line on a console nobody reads. A renderer is now
//    called by the host per render, so the failing one returns null and the
//    others still produce their element.
{
  const older = { ...react, useRef: undefined }
  const { seats } = mount((text) => text, older)
  assert.deepEqual(
    seats.map((seat) => seat.name),
    ['conversation.input.model.options', 'conversation.view', 'main', 'conversation.session.header.utilities', 'sidebar.panellist'],
    'every seat still registers: registration no longer builds the view',
  )
  const header = seats.find((seat) => seat.name === 'conversation.session.header.utilities').render({})
  assert.equal(header, null, 'the header chip that needs useRef renders nothing instead of throwing')
  assert.ok(seats.find((seat) => seat.name === 'conversation.input.model.options').render({}), 'the composer switches still render')
  assert.ok(
    seats.find((seat) => seat.name === 'sidebar.panellist').render({ size: 18 }),
    'the sidebar glyph still renders at the size its owner asks for',
  )
  ok('a throwing view costs its own output and no other seat')
}

// 5. A seat hands the host a renderer that returns an element, never a component
//    function. `register(spec, PanelView)` reads as "here is the panel" but the
//    host calls the value with the owner's props and renders what comes back --
//    a function comes back, so the panel and the sidebar glyph stayed blank
//    while the composer switches (which already returned an element) worked.
{
  const { seats } = mount()
  for (const seat of seats) {
    assert.equal(typeof seat.render, 'function', `${seat.name} registers a renderer`)
  }
  const at = (name) => seats.find((seat) => seat.name === name)
  const panel = at('main').render({})
  assert.equal(typeof panel, 'object', 'the main panel renderer returns an element, not a component')
  assert.equal(typeof panel.type, 'function', 'and that element still mounts the panel component')
  const view = at('conversation.view').render({})
  assert.equal(typeof view, 'object', 'the 编排 tab renderer returns an element too')
  const glyph = at('sidebar.panellist').render({ size: 18 })
  assert.equal(glyph.props.size, 18, 'the sidebar glyph takes its size from the owner that renders it')
  ok('every seat is a renderer that returns an element')
}

done()
