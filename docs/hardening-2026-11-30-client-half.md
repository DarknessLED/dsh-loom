# The client half that registered nothing (2026-11-30)

Two switches in the composer and an icon in the sidebar were reported missing
five times. Each time the fix was somewhere else: the manifest, the injection
form, the bundle generator. The real cause was in the bundle, and it was silent
by construction. This file records it because the failure mode — a plugin that
loads, runs, and mounts nothing — will happen again in another plugin.

## What was wrong

The host's slot service takes a callback and treats its **return value** as the
injection effect:

```js
slots.inject('conversation.input.left', () => slots.register({ … }, View))
```

This bundle called it with a generator:

```js
slots.inject('conversation.input.left', function* () { yield slots.register({ … }, View) })
```

A generator function returns an iterator. The service called it, got an object
that is neither a promise nor an effect, ignored it, and returned normally. So
`apply` ran to completion, logged nothing, and every seat stayed empty. Cordis's
own effect protocol *does* use generators elsewhere, which is why the shape
looked right; `SlotInjectionEffect` is not that protocol.

The proof is a 30-line simulation: load the real bundle as a lazy-CJS factory,
give it a slot service that records `register` calls, and call `apply`. With the
generator the recorded list is empty; with the arrow function it is the four
seats. `tests/self59/the-client-half-mounts-on-the-slot-service.test.mjs` does
exactly that against `client/index.js` itself, and it fails on the old file.

## Why four green specs did not catch it

`tests/panel-client.test.mjs` and
`tests/self58/the-switches-mount-whichever-way-the-host-hands-slots.test.mjs`
both stubbed the slot service like this:

```js
inject(name, generator) {
  const it = generator()
  const first = it.next()
  if (!first.done) collected.push({ name, value: first.value })
}
```

The stub iterated the generator. It modelled a host that does not exist, and
certified a bundle that mounted nothing. A stub is a claim about the host: when
it is more forgiving than the host, the spec measures the stub. Both stubs now
call the callback, refuse an iterator, and treat the return value as the effect.

This is the same lesson as `docs/hardening-2026-11-22-holdout.md`: an assertion
that cannot fail is not evidence, and a fixture that is kinder than production
turns a bug into a passing test.

## Three smaller defects found on the way

- **The tooltip read the read state.** `box` is `{loading, error, data, busy}`;
  the loop's answers live in `box.data.dispatch`. Reading `box.dispatch` yields
  `undefined` on every host, so the per-role model line disappeared and the
  sentence always said "执行：关" — including on a host where execution was on.
  Guarded by `tests/self59/a-chip-reads-the-payload.test.mjs`, which fails if
  `box.dispatch` or `box.rsi` reappears.
- **The tooltip still promised T3.** T3 was removed from this build; the string
  "由 T3 按 provider 起" was left behind and would have described a transport
  that no longer exists. The same spec fails on `由 T3 ` and on `armTransport`.
- **One broken component unmounted all four seats.** Every view was built before
  the first `inject` call, so a host whose React lacked `useRef` threw inside
  `HeaderChip` and took the composer switches with it. Seats are now built
  inside their own callback, and a throw costs that seat only — asserted by the
  fourth check in the mount spec.

## The fourth seat

The operator asked for a panel in the top bar as well: the session header now
carries a chip (`conversation.session.header.utilities#dsh-loom-status`) that
opens a small panel with the loop state, the five stages with the harness and
model group each one gets, the running campaigns, and a link to the full board.
It reads the same `/dsh-loom/state` route as the composer switches and the
sidebar panel, so the three surfaces cannot disagree.

## Where a dynamic half names its services

A third-party half on this host declares the services it wants on the module
exports, not on the manifest: `dsh-maestro-codex/lib/client.js` ends with
`exports.inject = ["slots", "configForms"]` and its `apply` then reads
`ctx.slots` directly. This bundle declared `exports.inject = []` and relied on a
fallback that asked for the service through `ctx.inject`; when the host stopped
calling that form back, `ctx.slots` stayed undefined, `mountHalf` returned, and
nothing registered -- no error, no seat, no pill. It now declares `['slots']`.

The `inject` list under `dsh.client` in `package.json` is a different thing: it
names *other client entries*, and the one entry this repository carried
(`@deepseek-ai/dsh-client-ui-slots`) is not a client entry at all. It is
removed; the only declaration that matters to the loader is the export above.

## A registered value is a renderer, not a component

Fixing the injection form was not enough: the two pills appeared and every other
seat stayed blank. The slot service calls the registered callback on every
render and puts the return value into the tree, so the second argument must be a
function that *returns an element*. This bundle passed component functions
(`() => PanelView`, `() => function Icon() {…}`). React received a function where
it expected an element and rendered nothing.

The same host's working third-party half shows the shape
(`dshmarket/client/client.js`, `slots.register({ name: 'main', … }, () => react.createElement('div', …))`
and `sidebar.panellist` as `(owner = {}) => react.createElement(Logo, { size: owner.size ?? 16 })`).
Every seat here now registers `(owner) => make(owner)`; the sidebar entry reads
`owner.size`, and a throw inside one render returns `null` for that seat only.

The spec that would have caught it is `every seat is a renderer that returns an
element`: it calls each render callback and asserts the result is an element
object whose `type` is a function, and that the panellist glyph receives
`{ size }`. It fails on the previous bundle.

## After a plugin reload the page still runs the old bundle

`~/.dsh/unlag-reload.log` is explicit: `plugin reload is manual: ask the user to
press the refresh button; do not restart the app`. The host row restarts on
`plugin_manager set_plugin`, but the page keeps the bundle it booted with until
it rebuilds. On this machine the last `interface rebuilt` line is
`2026-11-29T17:16:09Z`, hours before the seat fix landed, so the operator's page
has been showing the pre-fix bundle the whole time -- the two reloads restarted
the host half and changed nothing on screen. A page rebuild (the refresh button,
or F5) is the step that delivers this code.

## What is still not proven

The seats are proven at the bundle level, by a spec that fails on the old
bundle, and at the host's slot tree (`Slots.listSubTree` listed `dsh-loom-pills`
and `dsh-loom` under their slots earlier today). Whether the *rendered* chip
opens and reads on the operator's page is a browser question this environment
cannot answer; the chip's data path is proven only up to "reads the shared
route".
