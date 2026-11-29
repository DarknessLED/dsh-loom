// A page the host can serve without the browser half of the plugin.
//
// The composer switches live in `client/index.js`, which is a browser bundle the
// host has to compose into its boot graph. On this machine that composition
// never happens for a package that sits outside the profile (the one symlinked
// plugin is the one whose client half is missing), so the switches are invisible
// even though the host half works. This page is the same settings and the same
// two switches rendered by the host: one URL, no bundle, no composition.
//
// It is deliberately not a second source of truth. The state it prints comes
// from `panelState`, the actions it posts are the same `panelAction` the sidebar
// uses, and every write goes to `auto.json` / `switch.json` / `settings.json`
// with the same audit rows.
import { panelAction, panelState } from './api.js'

export const BOARD_PATH = '/dsh-loom/board'

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch])
}

function pct(value) {
  return Number.isFinite(value) ? `${Math.round(value * 100)}%` : '—'
}

// One row per role. The harness that will run is the first column, because that
// is the decision; the measured arm sits beside it so a restricted install can
// still see what the table would have preferred.
export function roleRows(auto) {
  const roles = Array.isArray(auto?.roles) ? auto.roles : []
  return roles
    .map((role) => {
      const fell = role.harnessNote
        ? `<div class="note">${escapeHtml(role.harnessNote)}</div>`
        : ''
      const measured =
        role.measuredArm && role.measuredArm !== role.harness
          ? `<span class="muted">测量最优 ${escapeHtml(role.measuredArm)}</span>`
          : ''
      return `<tr>
  <td><b>${escapeHtml(role.role)}</b></td>
  <td><code>${escapeHtml(role.harness)}</code>${measured}${fell}</td>
  <td><code>${escapeHtml(role.group || role.model || '—')}</code><div class="note">${escapeHtml(role.model || '')}</div></td>
  <td class="why">${escapeHtml(role.why || '')}</td>
</tr>`
    })
    .join('\n')
}

export function harnessChips(auto) {
  const allowed = new Set(Array.isArray(auto?.harnesses) ? auto.harnesses : [])
  const all = Array.isArray(auto?.allHarnesses) ? auto.allHarnesses : []
  return all
    .map((arm) => {
      const on = allowed.has(arm)
      const locked = arm === 'dsh'
      return `<button class="chip${on ? ' on' : ''}" data-kind="harness" data-arm="${escapeHtml(arm)}" data-on="${on ? '1' : '0'}"${locked ? ' disabled title="dsh 永远保留：没有它就没有能跑计划的东西"' : ''}>${escapeHtml(arm)}</button>`
    })
    .join('')
}

export function groupChips(auto) {
  const current = auto?.saved?.modelPlan ?? null
  const groups = ['premium', 'balanced', 'free']
  return groups
    .map((group) => {
      const on = current === group
      const model = auto?.models?.[group] ?? ''
      return `<button class="chip${on ? ' on' : ''}" data-kind="group" data-group="${group}" data-on="${on ? '1' : '0'}" title="${escapeHtml(model)}">${group}<span class="sub">${escapeHtml(model)}</span></button>`
    })
    .join('')
}

export function renderBoard(state) {
  const auto = state?.auto ?? {}
  const rsi = state?.rsi ?? {}
  const total = state?.campaigns ?? []
  const budget = total.reduce((sum, c) => sum + (Number(c.spendUsd) || 0), 0)
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>dsh-loom · Auto</title>
<style>
:root{color-scheme:light dark}
*,*::before,*::after{box-sizing:border-box}
html{overflow-x:hidden}
body{max-width:100vw;margin:0;font:14px/1.55 ui-sans-serif,system-ui,"Segoe UI",sans-serif;background:Canvas;color:CanvasText}
main{width:100%;max-width:940px;margin:0 auto;padding:22px 18px 60px}
h1{font-size:17px;margin:0 0 2px}
p.lead{margin:0 0 18px;opacity:.66;font-size:12.5px}
section{max-width:100%;min-width:0;border:1px solid color-mix(in srgb,CanvasText 14%,transparent);border-radius:12px;padding:14px 16px;margin:0 0 14px;background:color-mix(in srgb,CanvasText 3%,transparent)}
h2{font-size:12.5px;letter-spacing:.06em;text-transform:uppercase;opacity:.6;margin:0 0 10px}
.switches{display:flex;flex-wrap:wrap;gap:22px;align-items:center}
.sw{display:flex;align-items:center;gap:9px;min-width:0;cursor:pointer;user-select:none}
.sw .label{font-weight:600}
.track{position:relative;width:38px;height:22px;border-radius:999px;background:color-mix(in srgb,CanvasText 30%,transparent);transition:background .18s}
.track .knob{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .18s;box-shadow:0 1px 2px rgba(0,0,0,.25)}
.sw .track[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#4D6BFE)}
.sw .track[aria-checked="true"] .knob{transform:translateX(16px)}
.sw .hint{opacity:.6;font-size:12px;max-width:36ch;min-width:0;overflow-wrap:anywhere}
.scroll{max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch}
table{width:100%;min-width:640px;border-collapse:collapse;font-size:13px}
th:first-child,td:first-child,th:nth-child(2),td:nth-child(2),th:nth-child(3),td:nth-child(3){white-space:nowrap}
th,td{text-align:left;padding:7px 8px;vertical-align:top;overflow-wrap:anywhere;border-top:1px solid color-mix(in srgb,CanvasText 9%,transparent)}
th{font-size:11.5px;opacity:.6;font-weight:500;border-top:0}
code{font:12.5px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere}
.note{font-size:11.5px;opacity:.62;margin-top:2px}
.muted{font-size:11.5px;opacity:.55;margin-left:6px}
.why{opacity:.6;font-size:12px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{font:inherit;font-size:12.5px;max-width:100%;padding:5px 11px;border-radius:999px;border:1px solid color-mix(in srgb,CanvasText 22%,transparent);background:transparent;color:inherit;cursor:pointer;display:flex;align-items:center;gap:7px;overflow-wrap:anywhere}
.chip.on{border-color:var(--dsw-alias-brand-primary,#4D6BFE);color:var(--dsw-alias-brand-primary,#4D6BFE)}
.chip:disabled{opacity:.55;cursor:default}
.chip .sub{opacity:.55;font-size:11px}
.stats{display:flex;gap:26px;flex-wrap:wrap;font-size:12.5px;opacity:.75}
.busy{opacity:.5}
.err{color:#d33;font-size:12.5px;min-height:1.2em;margin-top:8px}
@media (max-width:640px){
  main{padding:16px 12px 44px}
  section{padding:12px 12px}
  .switches{gap:12px 16px}
  .sw .hint{max-width:100%}
  .stats{gap:8px 18px}
  .scroll table{min-width:0}
  .scroll th:nth-child(4),.scroll td:nth-child(4){display:none}
  .scroll th,.scroll td{white-space:normal}
  .scroll th:first-child,.scroll td:first-child,.scroll th:nth-child(2),.scroll td:nth-child(2),.scroll th:nth-child(3),.scroll td:nth-child(3){white-space:nowrap}
}
</style></head>
<body><main>
<h1>dsh-loom</h1>
<p class="lead">这一页由宿主直接渲染，不依赖插件的浏览器半区（那半区在这台机器上没有装进 boot graph，所以输入框里的两个开关看不到）。</p>

<section>
  <h2>开关</h2>
  <div class="switches">
    <label class="sw" data-kind="rsi"><span class="label">RSI</span>
      <span class="track" role="switch" aria-checked="${rsi.enabled ? 'true' : 'false'}" tabindex="0"><span class="knob"></span></span>
      <span class="hint">关着时循环不自己起新轮；已经跑着的轮不受影响。</span></label>
    <label class="sw" data-kind="auto"><span class="label">Auto</span>
      <span class="track" role="switch" aria-checked="${auto.enabled ? 'true' : 'false'}" tabindex="0"><span class="knob"></span></span>
      <span class="hint">每轮先按改动规划角色（${(auto.roles || []).map((r) => escapeHtml(r.role)).join(' → ') || '尚未读到计划'}），再按角色换 harness 与路由组。</span></label>
  </div>
  <div class="err" id="err"></div>
</section>

<section>
  <h2>角色 → harness → 路由组</h2>
  <div class="scroll">
  <table><thead><tr><th>角色</th><th>harness</th><th>组</th><th>依据</th></tr></thead>
  <tbody>${roleRows(auto)}</tbody></table>
  </div>
  <div class="stats" style="margin-top:10px">
    <span>难度 ${escapeHtml(auto.difficulty || auto.difficultyRule || '—')}</span>
    <span>任务 ${total.length} 个战役 · $${budget.toFixed(4)}</span>
  </div>
</section>

<section>
  <h2>允许的 harness</h2>
  <div class="chips">${harnessChips(auto)}</div>
  <p class="note">点一下切换。dsh 永远保留：没有它就没有能跑计划的东西。</p>
</section>

<section>
  <h2>Magpie 路由组</h2>
  <div class="chips">${groupChips(auto)}</div>
  <p class="note">组名交给网关挑具体模型；再点一次同一组表示取消（回到每角色各自的意图）。</p>
</section>
</main>
<script>
(function () {
  var err = document.getElementById('err')
  function say(text) { err.textContent = text || '' }
  function post(body) {
    return fetch('/dsh-loom/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({ reason: 'board page' }, body)),
    }).then(function (r) {
      return r.json().then(function (data) {
        if (!r.ok) throw new Error((data && data.error) || ('HTTP ' + r.status))
        return data
      })
    }).then(function () { location.reload() })
      .catch(function (e) { say(String(e.message || e)) })
  }
  document.addEventListener('click', function (event) {
    var chip = event.target.closest('.chip')
    if (chip) {
      if (chip.dataset.kind === 'harness') post({ action: 'harness', arm: chip.dataset.arm, enabled: chip.dataset.on !== '1' })
      else post({ action: 'modelPlan', modelPlan: chip.dataset.on === '1' ? null : chip.dataset.group })
      return
    }
    var sw = event.target.closest('.sw')
    if (!sw) return
    if (sw.dataset.kind === 'rsi') {
      var on = sw.querySelector('.track').getAttribute('aria-checked') === 'true'
      post({ action: on ? 'disable' : 'enable' })
    } else {
      var auto = sw.querySelector('.track').getAttribute('aria-checked') === 'true'
      post({ action: 'dispatch', enabled: !auto })
    }
  })
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' && event.key !== ' ') return
    var track = event.target.closest('.track')
    if (!track) return
    event.preventDefault()
    track.parentElement.click()
  })
})()
</script>
</body></html>`
}

// The page and the JSON it reads. The route is a prefix so `/dsh-loom/board` and
// anything under it answer the page, while POST stays on the one route that
// already knows how to write settings.
export function boardRoute({ runtime, config }) {
  return {
    name: 'dsh-loom-board',
    kind: 'prefix',
    path: BOARD_PATH,
    // The host hands the route a real response object and waits for it to be
    // written. A handler that only *returns* a decision leaves the socket open,
    // which looks exactly like a dead port -- that is how this page first
    // failed. Decide, then write, then return the decision for the spec.
    handler: async (req, res) => {
      const decision = decide(req)
      if (res && typeof res.writeHead === 'function') {
        res.writeHead(decision.status, decision.headers)
        if (typeof res.end === 'function') res.end(decision.body)
      }
      return decision
    },
  }

  function decide(req) {
    if ((req?.method ?? 'GET').toUpperCase() !== 'GET') {
      return { status: 405, headers: { allow: 'GET' }, body: 'method not allowed' }
    }
    // A handler that throws leaves the request hanging on this host -- the page
    // then looks like a dead port rather than a bug. Answer with the error
    // instead, so the next reader sees which field was missing.
    try {
      const state = panelState({ runtime, config })
      return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: renderBoard(state) }
    } catch (error) {
      return {
        status: 500,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body: `the board page could not read the state: ${error?.message ?? error}`,
      }
    }
  }
}

// Kept so a caller can assert the page and the JSON come from one state read.
export function boardState({ runtime, config }) {
  return panelState({ runtime, config })
}

export { panelAction }
