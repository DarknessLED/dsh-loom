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

## What is still not proven

The seats are proven at the bundle level and at the host's slot tree
(`Slots.listSubTree` lists `dsh-loom-pills` and `dsh-loom` under their slots).
Whether the *rendered* chip opens and reads on the operator's page is a browser
question this environment cannot answer; the chip's data path is proven only up
to "reads the shared route".
