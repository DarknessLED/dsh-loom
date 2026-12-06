// The shelf's client face: one page that shows the three answers it has.
//
// The library has been reachable only as JSON since `src/panel/research.js` was
// written: a reader who opened `/dsh-loom/research` in a browser saw a wall of
// objects. The loop's own shelf page is the work-record viewer, and a work
// record is the wrong unit to browse by — a reader starts from a question, not
// from an arXiv id.
//
// This is the host-rendered page, not a client plug-in, for the same reason the
// board is: the client half has to mount inside the host's slot service, and a
// page that cannot be reached cannot be fixed.
import { escapeHtml as esc } from './board.js'

const STYLE = `
  :root { color-scheme: light dark; }
  body { margin: 0; font: 14px/1.55 ui-sans-serif, system-ui, "Segoe UI", sans-serif;
         background: var(--dsw-alias-bg-primary, Canvas); color: var(--dsw-alias-text-primary, CanvasText); }
  header { padding: 18px 22px 10px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12)); }
  header h1 { margin: 0 0 4px; font-size: 16px; font-weight: 650; }
  header .sub { color: var(--dsw-alias-label-secondary, GrayText); font-size: 12.5px; }
  main { padding: 16px 22px 40px; max-width: 1180px; margin: 0 auto; }
  form { display: flex; gap: 8px; margin: 14px 0 18px; }
  input[type=search] { flex: 1 1 auto; min-width: 0; padding: 9px 12px; border-radius: 9px;
      border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.18)); background: var(--dsw-alias-bg-secondary, Field); color: inherit; }
  button { padding: 9px 14px; border-radius: 9px; border: 0; cursor: pointer;
      background: var(--dsw-alias-state-success-primary, #4D6BFE); color: #fff; font-weight: 550; }
  .card { border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12)); border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; }
  .card h2 { margin: 0 0 6px; font-size: 14px; }
  .meta { color: var(--dsw-alias-label-secondary, GrayText); font-size: 12px; }
  .row { padding: 9px 0; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08)); }
  .row:last-child { border-bottom: 0; }
  .row a { color: inherit; font-weight: 550; text-decoration: none; }
  .row a:hover { text-decoration: underline; }
  .kind { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600;
      background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.06)); margin-right: 6px; }
  .kind.method { color: var(--dsw-mark-method, #4D6BFE); }
  .kind.taste { color: var(--dsw-mark-taste, #b45309); }
  .kind.anomaly { color: var(--dsw-mark-anomaly, #b91c1c); }
  .snippet { color: var(--dsw-alias-label-secondary, GrayText); font-size: 12.5px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
  .empty { color: var(--dsw-alias-label-secondary, GrayText); font-style: italic; }
  pre { white-space: pre-wrap; word-break: break-word; font: 12.5px/1.6 ui-monospace, monospace; margin: 0; }
`

function page(title, body) {
  return `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${STYLE}</style></head>
<body><header><h1>调研库</h1><div class="sub">${esc(title)}</div></header><main>${body}</main></body></html>`
}

function kindTag(kind) {
  const k = esc(String(kind ?? 'method'))
  return `<span class="kind ${k}">${k}</span>`
}

/** The index: directions, the entry count, and a search box that works. */
export function renderIndexPage(index, insights = []) {
  const total = index?.total ?? {}
  const cards = (index?.directions ?? [])
    .map(
      (d) => `<div class="card">
      <h2><a href="/dsh-loom/research/${esc(d.slug)}">${esc(d.name)}</a></h2>
      <div class="meta">${d.works} works · ${d.summaries} read · ${d.figures} figures${d.built ? ` · built ${esc(d.built)}` : ''}</div>
    </div>`,
    )
    .join('')
  const entries = (insights ?? [])
    .slice(0, 12)
    .map(
      (e) => `<div class="row">${kindTag(e.kind)}
      <a href="/dsh-loom/research/insights/${esc(e.id)}">${esc(String(e.statement).slice(0, 180))}</a>
      <div class="meta">${e.direction ? esc(e.direction) + ' · ' : '只在账本里，未归入方向 · '}${e.paperCount} papers${
        e.tensions ? ` · ${e.tensions} tensions` : ''
      }</div></div>`,
    )
    .join('')
  const body = `
    <form method="get" action="/dsh-loom/research">
      <input type="search" name="q" placeholder="用一句话问：例如 holdout pool too small to detect a drop" autofocus>
      <button type="submit">搜索</button>
    </form>
    <p class="meta">${total.directions ?? 0} 个方向 · ${total.works ?? 0} 篇 · ${(insights ?? []).length} 条条目</p>
    <h2 style="font-size:14px;margin:22px 0 8px">条目（由已核验的 claim 合并而来）</h2>
    ${entries || '<p class="empty">还没有条目：先跑 scripts/research-insights.mjs。</p>'}
    <h2 style="font-size:14px;margin:22px 0 8px">方向</h2>
    <div class="grid">${cards || '<p class="empty">还没有构建任何方向。</p>'}</div>`
  return page(`索引 · ${total.works ?? 0} 篇`, body)
}

/** One search: the query, the hits, and what each hit answers. */
export function renderSearchPage(found) {
  const rows = (found?.results ?? [])
    .map(
      (r) => `<div class="row">
      <a href="/dsh-loom/research/${esc(r.slug)}/${esc(r.id)}">${esc(r.title)}</a>
      <span class="meta"> · ${esc(r.slug)}${r.year ? ` · ${r.year}` : ''}${Number.isFinite(r.score) ? ` · ${r.score}` : ''}</span>
      <div class="snippet">${esc(String(r.snippet).slice(0, 260))}</div></div>`,
    )
    .join('')
  const body = `
    <form method="get" action="/dsh-loom/research">
      <input type="search" name="q" value="${esc(found?.query ?? '')}">
      <button type="submit">搜索</button>
    </form>
    <p class="meta">“${esc(found?.query ?? '')}” · ${(found?.results ?? []).length} 个结果</p>
    ${rows || '<p class="empty">没有匹配。换个说法，或从方向索引进去。</p>'}`
  return page(`搜索 · ${found?.query ?? ''}`, body)
}

/** One entry: the statement, the quotation, the members, the disagreements. */
export function renderEntryPage(entry) {
  const body = `<div class="card"><pre>${esc(entry?.markdown ?? '')}</pre></div>
    <p class="meta"><a href="/dsh-loom/research">← 回索引</a></p>`
  return page(`条目 · ${String(entry?.id ?? '')}`, body)
}

/** One direction: clusters, works, and the entries that came out of it. */
export function renderDirectionPage(direction) {
  const clusters = (direction?.clusters ?? [])
    .map((c) => `<span class="kind">${esc(c.label)} ${c.count}</span>`)
    .join(' ')
  const entries = (direction?.insights ?? [])
    .map(
      (e) => `<div class="row">${kindTag(e.kind)}
      <a href="/dsh-loom/research/insights/${esc(e.id)}">${esc(String(e.statement).slice(0, 160))}</a>
      <div class="meta">${e.paperCount} papers</div></div>`,
    )
    .join('')
  const works = (direction?.works ?? [])
    .map(
      (w) => `<div class="row"><a href="/dsh-loom/research/${esc(direction.slug)}/${esc(w.id)}">${esc(w.title || w.id)}</a>
      <span class="meta"> · ${w.year ?? ''} · ${esc(w.cluster)}${w.citedBy ? ` · cited ${w.citedBy}` : ''}</span></div>`,
    )
    .join('')
  const body = `
    <p class="meta"><a href="/dsh-loom/research">← 索引</a> · ${(direction?.works ?? []).length} 篇${direction?.built ? ` · built ${esc(direction.built)}` : ''}</p>
    <p>${clusters}</p>
    <h2 style="font-size:14px;margin:20px 0 8px">条目</h2>
    ${entries || '<p class="empty">这个方向还没有条目。</p>'}
    <h2 style="font-size:14px;margin:20px 0 8px">工作</h2>
    ${works || '<p class="empty">空。</p>'}`
  return page(esc(direction?.name ?? direction?.slug ?? ''), body)
}
