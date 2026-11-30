// The 编排 tab used to open blank.
//
// Two separate failures hid behind that one empty panel. First the view read
// `auto.models` while `auto` was still null -- the very first render, before the
// state route answered -- so the component threw, the seat wrapper caught it and
// returned null, and the tab the person just clicked showed nothing. Second, even
// with data, `busyNow` was declared in another component factory, so rendering
// the harness cards threw the same way.
//
// A view that has not loaded yet says so; a view that has loaded renders its
// sections. This file renders the real bundle against both moments, because the
// source alone cannot tell "returns null on purpose" from "throws and gets
// swallowed".
//   node tests/self58/the-auto-page-renders-before-it-has-data.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

import { ok, done } from '../chaos/fixture.mjs'

const PAYLOAD = {
  rsi: { enabled: true },
  dispatch: {
    enabled: true,
    stages: ['triage', 'spec', 'implement', 'verify', 'review'],
    arms: { implement: 'codex' },
    roleModels: { implement: { group: 'premium', model: 'auto/deepseek-v4.1-flash' } },
    armExecution: 'execute',
    model: 'auto/deepseek-v4.1-flash',
    planSource: 'static',
  },
  auto: {
    enabled: true,
    roles: [{ role: 'implement', harness: 'codex', group: 'premium', model: 'auto/deepseek-v4.1-flash', measuredArm: 'codex', why: 'edits' }],
    harnesses: ['dsh', 'codex'],
    allHarnesses: ['dsh', 'codex'],
    harnessInfo: { dsh: { routable: true }, codex: { routable: true } },
    allGroups: { premium: 'auto/deepseek-v4.1-flash' },
    catalog: [
      { slug: 'auto/deepseek-v4.1-flash', name: 'DeepSeek v4.1 Flash', provider: 'magpie' },
      { slug: 'opencode-go/hungerg-free', name: 'hungerg-free', provider: 'opencode-go' },
    ],
    catalogError: null,
    saved: { harnesses: null, groups: ['premium'], models: null, modelPlan: null },
    planSource: 'static',
  },
}

// A renderer small enough to sit in a test: hooks are kept per component type,
// effects run once per pass, and a pass repeats while a setState marked it dirty.
function makeHarness(payloadFor) {
  let dirty = false
  const frames = new Map()
  let frame = null
  const withFrame = (type, run) => {
    const prev = frame
    if (!frames.has(type)) frames.set(type, { hooks: [], i: 0 })
    frame = frames.get(type)
    frame.i = 0
    try {
      return run()
    } finally {
      frame = prev
    }
  }
  const react = {
    createElement: (type, props, ...kids) => ({ type, props: props ?? {}, kids: kids.flat(6).filter((k) => k !== null && k !== false) }),
    Fragment: 'Fragment',
    useState(init) {
      const f = frame
      const i = f.i++
      if (!(i in f.hooks)) f.hooks[i] = typeof init === 'function' ? init() : init
      return [f.hooks[i], (next) => {
        f.hooks[i] = typeof next === 'function' ? next(f.hooks[i]) : next
        dirty = true
      }]
    },
    useEffect(fn) {
      frame.i++
      const stop = fn()
      if (typeof stop === 'function') void stop
    },
    useCallback(fn) {
      frame.i++
      return fn
    },
    useMemo(fn) {
      frame.i++
      return fn()
    },
    useRef(value) {
      frame.i++
      return { current: value }
    },
  }

  const registered = []
  const slots = {
    register(spec, render) {
      registered.push({ slot: spec?.name ?? null, render })
      return () => {}
    },
    inject(key, callback) {
      const scope = {
        register: (spec, render) => {
          registered.push({ slot: key, render })
          return () => {}
        },
        registerFactory: () => () => {},
      }
      if (typeof callback === 'function') callback(scope)
      return () => {}
    },
  }
  const ctx = {
    slots,
    get: (key) => (key === 'slots' ? slots : undefined),
    inject: (_deps, cb) => {
      try {
        cb(ctx)
      } catch {}
      return () => {}
    },
    effect: (fn) => {
      try {
        fn()
      } catch {}
      return () => {}
    },
    on: () => () => {},
    provide: () => {},
  }
  const fetchStub = () => payloadFor()
  const sandbox = {
    window: { __ModuleLoader__: { load: (reg) => { sandbox.record = reg } }, addEventListener() {}, location: { href: 'http://x/' }, setTimeout: () => 0, clearTimeout() {}, fetch: fetchStub },
    document: { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    console: { log() {}, warn() {}, error() {} },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    fetch: fetchStub,
  }
  sandbox.globalThis = sandbox
  sandbox.window.document = sandbox.document
  vm.runInNewContext(readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8'), sandbox, { filename: 'client/index.js' })
  const bundle = sandbox.record.factory((name) => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-slots') return slots
    throw new Error('the client half may only require react, asked for ' + name)
  })
  bundle.apply(ctx)
  return { registered, react, withFrame, markDirty: () => { dirty = true }, isDirty: () => dirty }
}

async function renderSeat(harness, slot, rounds = 12) {
  const seat = harness.registered.find((entry) => entry.slot === slot)
  assert.ok(seat, `the bundle registers ${slot}`)
  let text = ''
  for (let pass = 0; pass < rounds; pass += 1) {
    harness.markDirty()
    const parts = []
    const walk = (node) => {
      if (node == null || node === false || node === true) return
      if (typeof node === 'string' || typeof node === 'number') {
        parts.push(String(node))
        return
      }
      if (Array.isArray(node)) {
        node.forEach(walk)
        return
      }
      if (typeof node.type === 'function') {
        walk(harness.withFrame(node.type, () => node.type(node.props)))
        return
      }
      ;(node.kids || []).forEach(walk)
    }
    walk(seat.render({}))
    text = parts.join(' ').replace(/\s+/g, ' ').trim()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return text
}

// 1. Before the state route answers, the view says it is reading and does not
//    throw. This is the pass that used to blank the tab.
{
  const harness = makeHarness(() => new Promise(() => {}))
  const text = await renderSeat(harness, 'conversation.view')
  assert.match(text, /正在读取/, 'the view says it is reading instead of rendering nothing')
  ok('the 编排 view survives the null-data render')
}

// 2. With data, every section is on the page: the plan, the harnesses, the
//    groups. The harness card is the one that used to throw on `busyNow`.
{
  const harness = makeHarness(async () => ({ ok: true, json: async () => PAYLOAD }))
  const text = await renderSeat(harness, 'conversation.view')
  assert.match(text, /编排/, 'the page names itself')
  assert.match(text, /网关/, 'the gateway sits between the plan and the roles')
  assert.match(text, /magpie/, 'the gateway is named')
  assert.match(text, /implement/, 'the role row renders')
  assert.match(text, /auto\/deepseek-v4\.1-flash/, 'the role row names the model it would run on')
  assert.match(text, /可用的 CLI/, 'the harness column renders')
  assert.match(text, /可用的模型/, 'the model column renders')
  assert.match(text, /codex/, 'the allowed harness is named')
  assert.match(text, /opencode-go/, 'the catalog is offered, not only the routing groups')
  assert.doesNotMatch(text, /undefined|NaN|\[object Object\]/, 'nothing leaks a raw value into the page')
  ok('the 编排 view renders its sections once the route answers')
}

done()
