// The two switches disappeared from the composer while the host half kept
// working: `/dsh-loom/state` answered, the settings were being written, and the
// browser half had registered nothing at all. Every host shape must mount them,
// because the failure mode is silent -- the bundle loads, `apply` runs, nothing
// registers, and both the switches and the sidebar icon vanish with no error on
// screen.
//
// A spec that greps for the branches would pass even if none ran, so this one
// runs the bundle the way the host does: through the lazy-CJS loader, against
// each context shape in turn.
//   node tests/self58/the-switches-mount-whichever-way-the-host-hands-slots.test.mjs
import assert from 'node:assert/strict'

import { ok, done } from '../chaos/fixture.mjs'

const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (value) => [value, () => {}],
  useRef: (value) => ({ current: value }),
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  Fragment: 'fragment',
}

const captured = { factory: null, module: null }
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      captured.factory = spec.factory
      captured.module = spec.factory((name) => {
        if (name === 'react') return fakeReact
        throw new Error(`unexpected require: ${name}`)
      })
    },
  },
}

await import('../../client/index.js')

/** A slot service that runs each injection once, like the host does on mount. */
function slotService(collected) {
  return {
    // The host calls the callback and takes its *return value* as the effect.
    // This shim used to iterate a generator, which is the one shape the host
    // ignores -- so the bug it was supposed to catch passed every run.
    inject(name, callback) {
      const effect = callback()
      assert.equal(typeof effect?.[Symbol.iterator], 'undefined', `${name} must return an effect, not an iterator`)
      collected.push({ name, value: effect })
    },
    register(spec) {
      collected.push({ name: spec.name, spec })
      return () => {}
    },
  }
}

/** The registrations, as `slot#id`, sorted. */
function mountRows(seen) {
  return seen
    .filter((entry) => entry.spec)
    .map((entry) => `${entry.spec.name}#${entry.spec.id || entry.spec.key}`)
    .sort()
}

const BOTH = [
  'conversation.input.model.options#dsh-loom-switches',
  'conversation.session.header.utilities#dsh-loom-status',
  'conversation.view#dsh-loom-auto',
  'main#dsh-loom',
  'sidebar.panellist#dsh-loom',
]

// 1. The newest host hands a dynamic Client half a `get` function and no
//    `ctx.slots` and no `ctx.inject`. This is the shape that renders nothing.
{
  const seen = []
  const asked = []
  const ctx = {
    get(key) {
      asked.push(key)
      return key === 'slots' ? slotService(seen) : null
    },
  }
  captured.module.apply(ctx)
  assert.ok(asked.includes('slots'), 'apply asks the host for the slot service by name')
  assert.deepEqual(mountRows(seen), BOTH, `ctx.get mounts all three, got: ${mountRows(seen).join(', ')}`)
  ok('a host that only offers ctx.get mounts both switches and the sidebar entry')
}

// 2. A host that hands `ctx.slots` over directly. It wins over `get`, because a
//    service already in hand is the cheaper answer and the one the host chose.
{
  const seen = []
  const ctx = {
    slots: slotService(seen),
    get() {
      throw new Error('the service was already handed over; asking again is a second truth')
    },
  }
  captured.module.apply(ctx)
  assert.deepEqual(mountRows(seen), BOTH, 'the direct service still mounts all three')
  ok('a host handing over ctx.slots mounts all three and does not ask again')
}

// 3. An older host that only offers `ctx.inject(['slots'], …)`. Keeping it means
//    the same bundle still works where the direct service is not exposed.
{
  const seen = []
  const ctx = {
    inject(deps, fn) {
      assert.deepEqual(deps, ['slots'], 'the legacy path asks for the same service by name')
      fn({ slots: slotService(seen) })
    },
  }
  captured.module.apply(ctx)
  assert.deepEqual(mountRows(seen), BOTH, 'the legacy path still registers all three')
  ok('the older ctx.inject hand-over still mounts them')
}

// 4. No service at all: the bundle must do nothing rather than throw, because a
//    client half that throws takes the whole plugin page down with it -- and it
//    must say so, or the next disappearance is again a silent one.
{
  const errors = []
  const original = console.error
  console.error = (...args) => errors.push(args.join(' '))
  try {
    assert.doesNotThrow(() => captured.module.apply({}), 'a context without slots is tolerated')
  } finally {
    console.error = original
  }
  assert.match(errors.join('\n'), /no slot service/, 'a host with no slot service is named, not swallowed')
  ok('a context with no slot service is a no-op that says why')
}

done()
