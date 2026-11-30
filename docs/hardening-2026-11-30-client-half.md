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

## Two reasons the 编排 tab opened blank (2026-11-30 晚)

The tab was registered and selectable, and clicking it produced an empty panel.
Two independent throws, both swallowed by the per-seat guard that keeps one bad
view from taking the others down:

1. `groups = (auto && auto.allGroups) || auto.models || {}` ran on the very first
   render, when the state route had not answered and `auto` was still `null`.
   `auto.models` on `null` is a TypeError, so the renderer threw before it could
   return its own "正在读取…" line.
2. `busyNow(box)` was declared inside the panel factory. It is not in scope in
   `AutoView`; every harness card and every group chip called it, so the view
   threw as soon as data arrived. The first failure hid the second.

Both are proven from the bundle, not from the screen: rendering the real bundle
with a payload that never answers throws
`TypeError: Cannot read properties of null (reading 'models')` on the previous
commit, and renders `编排 … 开局先规划 … 可用 harness … 可用模型` on this one.
`tests/self58/the-auto-page-renders-before-it-has-data.test.mjs` holds both
moments -- null data renders the reading line, answered data renders every
section -- and fails on the old bundle.

The lesson is the one this file keeps relearning: the per-seat `try/catch` is
what makes a broken view cost one seat instead of four, and it is also what makes
a broken view look like a view that has nothing to say. A guard that swallows
needs a spec that renders.

## The switches now read as menu rows, and answer the click

They were pills with a track and a 开/关 caption, moved into the model menu: a
control that keeps the composer's shape inside a list of host rows reads as a
different kind of thing. Now each row is label-left / switch-right, the track is
32×18 with a 14px knob (the size the reasoning slider draws at), on is
`--dsw-alias-brand-primary`, and both transitions use the host's
`cubic-bezier(.2,.8,.2,1)` so the knob arrives instead of blinking.

The lag was not animation: the knob only moved after `POST` and a full re-read.
The click now writes an optimistic value into an `over` map, the POST still
decides the truth, a rejected write deletes the override and prints why, and a
confirmed read retires it. The switch also re-reads every 10s, so a loop started
from the panel or the ticker stops showing a stale "off". The same optimistic
pattern was applied to the harness and group chips on the 编排 page, which had
the identical wait.

`tests/self58/the-composer-has-two-pills.test.mjs` grew two checks for the two
properties that make it feel immediate: the optimistic write exists, and the
re-read exists.

## The 编排 tab is a route, and the model column is the install's catalog

Two complaints, one shape: the tab listed facts but did not show the thing it
exists for -- that a role's work leaves the loop, crosses the gateway, and comes
back as a specific model.

The top half is now that route, drawn the way magpie draws its own: the plan on
the left (`spec-superflow` or the measured table), a connector, the gateway in
the middle (`magpie · 127.0.0.1:3425`), and one row per role on the right. A row
names the harness, an arrow, and the model slug it would actually run on -- with
the routing group as a small caption, because "premium" is a label for a
decision, not the thing the gateway is asked for. Hovering a row shows the reason
the harness was picked and the note explaining any fallback.

The bottom half is the settings half, in the shape ccgui's CLI page uses:
harnesses on the left (each with installed / not-installed next to its switch,
`dsh` locked on), models on the right, grouped by the provider that declares
them. The model list is **the install's own catalog**, not the gateway's three
routing groups: `~/.dsh/settings.yaml` declares seventeen models across three
providers, and a person choosing "which models may Auto use" means those
seventeen. `src/dispatch/model-catalog.js` reads that file without a YAML
dependency, and the round folds the result into
`config.session.dispatch.models.allowed`, so a model switched off here does not
appear in the next attempt -- the same defect the group list had, in a new
column.

Two smaller things worth recording:

- The knob's easing is one curve for the whole travel,
  `cubic-bezier(.34,1.28,.64,1)`: it overshoots by about a pixel and settles. The
  previous `(.2,.8,.2,1)` was correct but read as "delayed" next to the host's
  own switches, which overshoot slightly.
- The catalog parser only accepts `- id:` entries **inside** a provider's
  `models:` block, and dedupes by slug. An id outside such a block names no
  provider, so it would produce a model the gateway has no address for; inventing
  one is worse than a short list.

`tests/self58/the-auto-page-changes-the-round.test.mjs` grew three checks: an
allowed model is what the role runs on, the catalog is read from the settings
file, and a missing file reports why instead of looking empty.
`tests/self58/the-auto-page-renders-before-it-has-data.test.mjs` grew checks for
the gateway node and for a catalog model appearing in the right-hand column.

What this still does not prove: the layout has been checked by a micro-renderer
and by the spec suite, not in a browser, so container width and scroll behaviour
on the host's `conversation.view` surface are still assumptions.

## The 编排 tab was rewritten against the two reference screens

The first version was ours, not theirs: rounded cards of our own invention, no
marks, and a link labelled 完整面板 that opened a page the reader had already
left. The rewrite follows what the two reference UIs actually do.

**Top half, magpie's shape.** One row of nodes — 规划 → magpie 网关 (brand
border, `127.0.0.1:3425`, a `按顺序` pill) → one line per role, each line a
brand dot, the role, its harness mark and name, `→`, the model's mark and slug,
and the routing group in tertiary text. A role whose harness is switched off or
whose model is not allowed drops to tertiary and loses its dot's colour, so the
page answers "what would run" without a second table.

**Bottom half, ccgui's shape.** Two cards. Left: `可用 CLI（这台机器上）`, one
row per arm — mark, name, `内置`/`已安装`/`未安装 · <reason>`, switch. Right:
`可用的模型（安装里已配置的）`, grouped by provider with an uppercase caption,
each row a name, its slug in mono, and a switch; the list scrolls inside a
320px box so the tab never grows past the window. The last remaining model
cannot be switched off.

Marks are inline SVG (`HARNESS_MARK`, `MODEL_MARK`): the DeepSeek whale for
`dsh`, a starburst for `cc`, the knot for `codex`, an orbit for `agy`, crossed
strokes for `grok`, a gateway glyph for magpie and a lettered tile for any other
provider. Every colour is a host token; the only literal is the brand
fallback inside `var(--dsw-alias-brand-primary, #4D6BFE)`.

**How it was built.** The port was written by a subagent through the loop's own
CLI transport — `runViaCli({ arm: 'cc', model: 'auto/gpt-6-luna' })` — after
`auto/claude-haiku-5-5` answered 403 from the gateway (`OpenCode Go: Model access
is disabled`) and `group/smart-split` answered 410 (`hungerg-free has been
deprecated`). Both are recorded here so nobody recommends that pair again.

**What is still unproven.** No screenshot: this machine has no browser
automation, so the layout was checked with the micro-renderer that drives the
real bundle (`conversation.view -> "编排 … magpie 网关 … 可用的 CLI … 可用的模型
… opencode-go"`) and with `tests/self58/the-auto-page-changes-the-round` and
`the-auto-page-renders-before-it-has-data`. Widths, wrapping and the host's view
chrome remain assumptions until someone opens the tab.

**Two CLIs are not wired, and the page now says so.** `agy` exists at
`C:/Software/agy/antigravity.exe` but has no magpie pairing: it asks for
`GEMINI_API_KEY`, and when given one it forwards its own model name
(`gemini-3.1-pro-preview`), which the gateway refuses (`Name a model as
provider/model`). `grok` is not installed at all. Neither is a switch that
should look available.
