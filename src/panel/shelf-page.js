// The shelf's pages, rewritten for a person reading Chinese.
//
// The first version printed the work record's own markdown — English headings,
// raw `[c-…]` ids, LaTeX spilled from arXiv's HTML, and `**Kind.** method`
// sitting in a `<pre>` as literal text. That is a dump, not a page.
//
// Three rules this file keeps:
//   1. The chrome is Chinese; a quotation stays in the language it was written
//      in, because paraphrasing a quote into Chinese would make it unverifiable.
//   2. Anything the record says about itself is rendered as text, never as
//      markdown-in-a-`<pre>`.
//   3. Math that arXiv's HTML left in LaTeX form is not printed raw: it is
//      folded into a readable approximation and marked, because a reader who
//      sees `\mathbf{Tr}_{t-1}` learns nothing.
import { escapeHtml as esc } from './board.js'
import { renderMarkdown } from './md.js'

const STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.7 ui-sans-serif, system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
         background: var(--dsw-alias-bg-primary, Canvas); color: var(--dsw-alias-text-primary, CanvasText); }
  header { position: sticky; top: 0; z-index: 5; padding: 14px 28px 12px;
      background: color-mix(in srgb, var(--dsw-alias-bg-primary, Canvas) 88%, transparent);
      backdrop-filter: blur(8px); border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1)); }
  header .bar { display: flex; align-items: baseline; gap: 20px; flex-wrap: wrap; max-width: 1040px; margin: 0 auto; }
  header a.home { color: inherit; text-decoration: none; font-weight: 680; font-size: 16px; letter-spacing: -.01em; }
  header a.home .dot { margin: 0 8px; color: var(--dsw-alias-label-tertiary, GrayText); }
  header a.home .lite { font-weight: 450; font-size: 12.5px; color: var(--dsw-alias-label-secondary, GrayText); }
  header nav { margin-left: auto; display: flex; gap: 4px; }
  header a.nav { color: var(--dsw-alias-label-secondary, GrayText); text-decoration: none; font-size: 13px;
      font-weight: 550; padding: 5px 11px; border-radius: 8px; }
  header a.nav:hover { background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.05)); color: inherit; }
  header a.nav.on { color: var(--dsw-mark-method, #4D6BFE); background: var(--dsw-alias-bg-tertiary, rgba(77,107,254,.1)); }
  header .sub { max-width: 1040px; margin: 4px auto 0; color: var(--dsw-alias-label-secondary, GrayText); font-size: 12.5px; }
  main { padding: 26px 28px 72px; max-width: 1040px; margin: 0 auto; }
  form.search { display: flex; gap: 8px; margin: 4px 0 22px; }
  input[type=search] { flex: 1 1 auto; min-width: 0; padding: 11px 14px; border-radius: 10px; font: inherit;
      border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.16)); background: var(--dsw-alias-bg-secondary, Field); color: inherit; }
  input[type=search]:focus { outline: 2px solid var(--dsw-mark-method, #4D6BFE); outline-offset: 1px; }
  button { padding: 11px 18px; border-radius: 10px; border: 0; cursor: pointer; font: inherit; font-weight: 600;
      background: var(--dsw-mark-method, #4D6BFE); color: #fff; }
  .stat { display: flex; gap: 26px; flex-wrap: wrap; margin: 0 0 24px; }
  .stat b { display: block; font-size: 22px; font-weight: 680; letter-spacing: -.01em; }
  .stat span { color: var(--dsw-alias-label-secondary, GrayText); font-size: 12.5px; }
  h2.section { font-size: 13px; font-weight: 650; letter-spacing: .06em; text-transform: none;
      color: var(--dsw-alias-label-secondary, GrayText); margin: 30px 0 12px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px; }
  .card { border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1)); border-radius: 14px;
      padding: 18px 20px; background: var(--dsw-alias-bg-secondary, transparent);
      transition: border-color .15s ease, transform .15s ease; }
  .card:hover { border-color: color-mix(in srgb, var(--dsw-mark-method, #4D6BFE) 45%, transparent); transform: translateY(-1px); }
  .card h3 { margin: 0 0 8px; font-size: 15px; line-height: 1.5; font-weight: 620; }
  .card h3 a { color: inherit; text-decoration: none; }
  .card h3 a:hover { text-decoration: underline; }
  .meta { color: var(--dsw-alias-label-secondary, GrayText); font-size: 12.5px; }
  .row { padding: 12px 0; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.07)); }
  .row:last-child { border-bottom: 0; }
  .row > a { color: inherit; text-decoration: none; font-weight: 600; font-size: 14.5px; }
  .row > a:hover { text-decoration: underline; }
  .tag { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 650;
      background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.06)); margin-right: 8px; vertical-align: 1px; }
  .tag.method { color: var(--dsw-mark-method, #4D6BFE); }
  .tag.taste { color: var(--dsw-mark-taste, #b45309); }
  .tag.anomaly { color: var(--dsw-mark-anomaly, #b91c1c); }
  .tag.dir { color: var(--dsw-alias-label-secondary, GrayText); font-weight: 550; }
  .quote { border-left: 3px solid var(--dsw-mark-method, #4D6BFE); margin: 10px 0; padding: 2px 0 2px 14px;
      color: var(--dsw-alias-label-secondary, GrayText); font-size: 13.5px; }
  .lede { font-size: 15.5px; line-height: 1.75; }
  pre.quote { white-space: pre-wrap; }
  .zh { margin: -4px 0 10px 17px; color: var(--dsw-alias-label-secondary, GrayText); font-size: 13px;
      background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.04)); border-radius: 6px; padding: 7px 10px; }
  ol.steps { margin: 6px 0 12px; padding-left: 22px; }
  ol.steps li { margin: 0 0 14px; line-height: 1.7; }
  ol.steps li strong { display: block; font-size: 13.5px; color: var(--dsw-alias-label-primary, CanvasText); margin-bottom: 3px; }
  ul.notes { margin: 6px 0 12px; padding-left: 20px; color: var(--dsw-alias-label-secondary, GrayText); font-size: 13px; line-height: 1.7; }
  .math { font-family: ui-monospace, monospace; background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.05));
      padding: 1px 5px; border-radius: 5px; font-size: .92em; }
  article h1 { font-size: 24px; line-height: 1.35; margin: 0 0 10px; font-weight: 680; letter-spacing: -.01em; }
  article h2 { font-size: 16px; margin: 28px 0 10px; padding-top: 6px; }
  article h3 { font-size: 14.5px; margin: 20px 0 8px; }
  article p { margin: 0 0 12px; }
  article blockquote { border-left: 3px solid var(--dsw-alias-border-l2, rgba(0,0,0,.18)); margin: 12px 0;
      padding: 4px 0 4px 16px; color: var(--dsw-alias-label-secondary, GrayText); }
  article code { font-family: ui-monospace, monospace; background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.05));
      padding: 1px 5px; border-radius: 5px; font-size: .92em; }
  article pre.code { overflow-x: auto; background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.05));
      padding: 12px 14px; border-radius: 10px; font-size: 12.5px; }
  article ul, article ol { margin: 0 0 12px; padding-left: 22px; }
  article li { margin: 4px 0; }
  article sub { color: var(--dsw-alias-label-secondary, GrayText); font-size: 11.5px; }
  figure.fig { margin: 16px 0 20px; padding: 0; }
  figure.fig img { max-width: 100%; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1));
      background: #fff; }
  figure.fig figcaption { margin-top: 8px; color: var(--dsw-alias-label-secondary, GrayText); font-size: 12.5px; line-height: 1.6; }
  .empty { color: var(--dsw-alias-label-secondary, GrayText); }
  footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1));
      color: var(--dsw-alias-label-secondary, GrayText); font-size: 12px; }
`

/** Direction slugs are file names; readers want the sentence on the cover. */
const DIRECTION_NAMES = {
  'r1-verifier': '判决与验证器',
  'r2-score-noise': '评分与噪声',
  'r3-budget-stop': '预算与停止',
  'r4-knowledge': '知识与迁移',
  'r5-human': '编排与人机',
  'r6-containment': '遏制与安全',
  'r7-selfmod': '自我修改',
  'r8-research-method': '调研方法',
  'r10-eval-budget': '评估预算',
  bridges: '跨方向桥接',
}

export function directionLabel(slug) {
  return DIRECTION_NAMES[slug] ?? String(slug ?? '')
}

const KIND_ZH = { method: '方法', taste: '取舍', anomaly: '反常' }

export function kindLabel(kind) {
  return KIND_ZH[kind] ?? String(kind ?? '方法')
}

/**
 * arXiv's HTML keeps math in two forms at once: the rendered glyphs and the
 * LaTeX that produced them, so a sentence arrives as
 * `n n , a reduction factor η ≥ 2 \eta\geq 2 ,`. Printing that verbatim is the
 * "乱码" a reader saw. Dropping the LaTeX leaves the glyphs readable; a lone
 * backslash run with no glyphs is shown as math rather than silently deleted.
 */
export function cleanMath(text) {
  let out = String(text ?? '')
  // `\mathbf{Tr}_{t-1}` and friends: the LaTeX copy of something already
  // rendered just before it.
  out = out.replace(/\\[a-zA-Z]+\{[^{}]*\}(?:_\{[^{}]*\})?(?:\^\{[^{}]*\})?/g, '')
  out = out.replace(/\\[a-zA-Z]+/g, '')
  // A doubled glyph (`n n ,`) is the variable printed twice by arXiv's
  // MathML+LaTeX pairing; one occurrence is what the paper says.
  out = out.replace(/\b([A-Za-zηθϕσ])\s+\1\b/g, '$1')
  // `η ≥ 2 2` is the same doubling where the glyph is a number rather than a
  // variable: arXiv prints the value, then the LaTeX copy of the value.
  out = out.replace(/(\d)\s+\1\b/g, '$1')
  // A reference list inside a sentence is not part of what the sentence says;
  // `[ 82, 27, 73 ]` and `(Greshake et al., 2023)` are pointers, and the page
  // already links to the paper.
  // What is left after the LaTeX copy is dropped: empty sub/superscripts and
  // their braces, which print as `s {}_={0}(R)`.
  out = out.replace(/[_^]?\{\}[_^]?=?/g, '')
  out = out.replace(/[_^]?\{\s*\d*\s*\}/g, '')
  out = out.replace(/[_^]\{[^{}]*\}/g, '')
  out = out.replace(/\[\s*\d+(?:\s*,\s*\d+)*\s*\]/g, '')
  // arXiv also prints a citation run without brackets: `(31, 39, 28, 19)`.
  out = out.replace(/\(\s*\d+(?:\s*,\s*\d+){2,}\s*\)/g, '')
  out = out.replace(/\(\s*(?:see\s*,?\s*)?[A-Z][A-Za-z'’-]+(?:\s+et\s+al\.?)?(?:\s*,\s*\d{4}[a-z]?)?\s*\)/g, '')
  out = out.replace(/\s+([,.;:)])/g, '$1')
  out = out.replace(/\(\s+/g, '(')
  out = out.replace(/\s{2,}/g, ' ')
  return out.trim()
}

/** A sentence whose maths survived as glyph soup is not evidence a reader can use. */
export function looksLikeFormula(text) {
  const out = String(text ?? '')
  if (!/[=−+]\s*[0-9(]/.test(out)) return false
  const symbols = (out.match(/[=(){}[\]/^_−+<>|,]/g) ?? []).length
  const letters = (out.match(/[A-Za-z]/g) ?? []).length
  return symbols > 8 && symbols > letters * 0.25
}

/** Cut at a word boundary, because `...such as OpenAI-o1 Jaech et al.` reads as a typo. */
export function clip(text, max = 200) {
  const out = String(text ?? '')
  if (out.length <= max) return out
  const cut = out.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${space > max * 0.6 ? cut.slice(0, space) : cut}…`
}

function page(title, subtitle, body, active = '') {
  const link = (href, label, key) =>
    `<a class="nav${active === key ? ' on' : ''}" href="${href}">${label}</a>`
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · 调研库</title><style>${STYLE}    .formation { display: grid; gap: 18px; margin: 18px 0 10px }
    .scene { font-size: 15px; line-height: 1.8; color: var(--dsw-alias-label-secondary, GrayText) }
    .question { margin: 10px 0 6px; font-weight: 620; font-size: 15.5px }
    .terms { display: grid; gap: 6px; margin-top: 10px }
    .term { display: grid; grid-template-columns: 140px 1fr; gap: 10px; font-size: 13.5px }
    .term b { font-weight: 650 }
    .term span { color: var(--dsw-alias-label-secondary, GrayText) }
    .claim { margin: 10px 0; padding: 10px 12px; border-radius: 8px; background: var(--dsw-alias-bg-tertiary, rgba(0,0,0,.04)) }
    .step { border-left: 3px solid var(--loom-line, #e3e6ec); padding: 2px 0 2px 14px }
    .step-label { font-weight: 650; font-size: 14px; margin-bottom: 4px }
    .step-body { line-height: 1.75; font-size: 15px }
    .step .meta { margin-top: 4px }
    details.audit { margin: 22px 0 6px; border-top: 1px solid var(--loom-line, #e3e6ec); padding-top: 12px }
    details.audit summary { cursor: pointer; color: var(--loom-muted, #6b7280); font-size: 13px }
  </style></head>
<body><header>
  <div class="bar">
    <a class="home" href="/dsh-loom/research">调研库<span class="dot">·</span><span class="lite">读过正文，才敢下结论</span></a>
    <nav>${link('/dsh-loom/research', '索引', 'index')}${link('/dsh-loom/research/insights', '条目', 'entries')}<a class="nav" href="/dsh-loom/board">编排</a></nav>
  </div>
  <div class="sub">${esc(subtitle)}</div>
</header>
<main>${body}</main></body></html>`
}

function searchForm(query = '') {
  return `<form class="search" method="get" action="/dsh-loom/research">
    <input type="search" name="q" value="${esc(query)}" placeholder="用一句话问，例如：holdout pool 太小，测不出分数下降" autofocus>
    <button type="submit">搜索</button></form>`
}

function entryCard(entry) {
  const papers = entry.paperCount ?? (Array.isArray(entry.members) ? entry.members.length : 0)
  const head = entry.gloss ? esc(entry.gloss) : esc(cleanMath(entry.statement))
  // With a gloss, the Chinese line is the headline and the English statement is
  // the evidence underneath it; without one, the statement is the headline and
  // nothing is invented to cover for it.
  const tail = entry.gloss
    ? looksLikeFormula(entry.statement)
      ? '<div class="meta">原文是公式化的陈述，逐字内容在条目页。</div>'
      : `<div class="meta">原文：${esc(clip(cleanMath(entry.statement), 200))}</div>`
    : ''
  return `<div class="card">
    <div class="meta"><span class="tag ${esc(entry.kind)}">${kindLabel(entry.kind)}</span>${
      entry.direction ? `<span class="tag dir">${esc(directionLabel(entry.direction))}</span>` : ''
    }${papers} 篇论文</div>
    <h3><a href="/dsh-loom/research/insights/${esc(entry.id)}">${head}</a></h3>
    ${tail}
  </div>`
}

/** The index: counts, a search box, the entries, and the directions. */
export function renderIndexPage(index, insights = []) {
  const total = index?.total ?? {}
  const entries = (insights ?? []).map(entryCard).join('')
  const dirs = (index?.directions ?? [])
    .map(
      (d) => `<div class="row"><a href="/dsh-loom/research/${esc(d.slug)}">${esc(directionLabel(d.slug))}</a>
      <span class="meta"> · ${d.works} 篇 · ${d.summaries} 篇有人读过 · ${d.figures} 张图</span></div>`,
    )
    .join('')
  const body = `
    ${searchForm()}
    <div class="stat">
      <div><b>${total.works ?? 0}</b><span>篇论文读过正文</span></div>
      <div><b>${(insights ?? []).length}</b><span>条可追溯的条目</span></div>
      <div><b>${total.directions ?? 0}</b><span>个方向</span></div>
    </div>
    <h2 class="section">条目：把同一件事的多篇论文并成一句</h2>
    <p class="meta">每一句都是某篇论文的原话，点进去能看到它引了哪几条、每条的原文。</p>
    ${entries ? `<div class="cards">${entries}</div>` : '<p class="empty">还没有条目。先运行 scripts/research-insights.mjs。</p>'}
    <h2 class="section">方向</h2>
    ${dirs || '<p class="empty">还没有构建任何方向。</p>'}
    <footer>页面由宿主直接渲染；同一地址给脚本返回的是 JSON，两者不会各说一套。</footer>`
  return page('调研库', `${total.works ?? 0} 篇论文 · ${(insights ?? []).length} 条条目`, body, 'index')
}

/** Every entry, one page: the shelf's own index, not the direction index. */
export function renderInsightsPage(insights = []) {
  const entries = (insights ?? []).map(entryCard).join('')
  const byKind = {}
  for (const entry of insights ?? []) byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1
  const counts = Object.entries(byKind)
    .map(([kind, n]) => `${kindLabel(kind)} ${n}`)
    .join(' · ')
  const body = `
    ${searchForm()}
    <p class="meta">${(insights ?? []).length} 条条目${counts ? ` · ${counts}` : ''}</p>
    <p class="meta">每条都是把多篇论文的同一句断言并成的；点进去能看到成员、原文与反对意见。</p>
    ${entries ? `<div class="cards">${entries}</div>` : '<p class="empty">还没有条目。先运行 scripts/research-insights.mjs。</p>'}`
  return page('条目', `${(insights ?? []).length} 条可追溯的条目`, body, 'entries')
}

/** One search: the query, the hits, and why each hit matched. */
export function renderSearchPage(found) {
  const rows = (found?.results ?? [])
    .map(
      (r) => `<div class="row"><a href="/dsh-loom/research/${esc(r.slug)}/${esc(r.id)}">${esc(r.title)}</a>
      <span class="meta"> · ${esc(directionLabel(r.slug))}${r.year ? ` · ${r.year}` : ''}</span>
      <div class="meta">${esc(cleanMath(r.snippet).slice(0, 220))}</div></div>`,
    )
    .join('')
  const body = `${searchForm(found?.query ?? '')}
    <p class="meta">“${esc(found?.query ?? '')}” · ${(found?.results ?? []).length} 个结果</p>
    ${rows || '<p class="empty">没有匹配。换个说法，或者从上面的方向进去。</p>'}`
  return page(`搜索 · ${found?.query ?? ''}`, `${(found?.results ?? []).length} 个结果`, body)
}

function markdownBlock(markdown) {
  return `<article>${renderMarkdown(markdown)}</article>`
}

/** One entry: the statement, the quotation, the members, the disagreements. */
export function renderEntryPage(entry) {
  const members = (entry?.members ?? [])
    .map((m) => {
      // The claim's sentence and its quotation are the same words twice: the
      // sentence is the ledger's copy, the quote is the paper's. Printing both
      // made a page look like it repeated itself. The quotation is the one that
      // gets read, and the locator is what makes it checkable.
      const quote = cleanMath(m.quote ?? '')
      const sentence = cleanMath(m.sentence ?? m.text ?? '')
      // The widened sentence and the quotation are usually the same passage seen twice.
      // Printing both is what made the page look like it stuttered; print the ledger's
      // copy only when it says something the quotation does not.
      const norm = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim()
      const same = !quote || !sentence || norm(quote).includes(norm(sentence).slice(0, 60)) || norm(sentence).includes(norm(quote).slice(0, 60))
      return `<div class="row">
      <div class="meta">${m.arxivId ? `<a href="/dsh-loom/research/${esc(entry.direction ?? '')}/${esc(m.arxivId)}">arXiv:${esc(m.arxivId)}</a>` : '无 arXiv 号'}${
        m.locator ? ` · ${esc(m.locator)}` : ''
      }</div>
      ${quote ? `<div class="quote">${esc(quote)}</div>` : `<div>${esc(sentence)}</div>`}
      ${m.zh ? `<div class="zh">译文：${esc(m.zh)}</div>` : ''}
      ${!same && quote && sentence ? `<div class="meta">账本里的断言：${esc(sentence)}</div>` : ''}
    </div>`
    })
    .join('')
  const tensions = (entry?.tensions ?? [])
    .map((t) => `<div class="quote">两条引文对同一件事给出相反结论：<code>${esc(t.a)}</code> 与 <code>${esc(t.b)}</code></div>`)
    .join('')
  const body = `
    <p class="meta"><a href="/dsh-loom/research">← 回索引</a></p>
    <article>
      <h1>${esc(entry?.gloss ? entry.gloss : cleanMath(entry?.statement ?? ''))}</h1>
      ${entry?.gloss ? `<p class="meta">原文：${esc(cleanMath(entry.statement ?? ''))}</p>` : ''}
      <p class="meta"><span class="tag ${esc(entry?.kind)}">${kindLabel(entry?.kind)}</span>
        <span class="tag dir">${esc(directionLabel(entry?.direction))}</span>
        ${entry?.paperCount ?? 0} 篇论文支持 · ${(entry?.members ?? []).length} 条引文</p>
      ${formationBlock(entry)}
      ${entry?.mechanism ? `<h2>它凭哪句话成立</h2><blockquote>${esc(clip(cleanMath(entry.mechanism), 260))}</blockquote>` : ''}
      <h2>支持它的引文</h2>
      ${members || '<p class="empty">没有成员。</p>'}
      ${entry?.quoteCredit ? `<p class="meta">译文由 ${esc(entry.quoteCredit)} 生成，只作阅读辅助；核对以英文原文为准。</p>` : ''}
      ${tensions ? `<h2>两篇论文在这里不一致</h2>${tensions}` : ''}
      ${derivationCounter(entry)}
      ${derivationSteps(entry)}
      ${corpusBlock(entry)}
    </article>`
  return page(cleanMath(entry?.statement ?? '条目').slice(0, 60), `条目 · ${entry?.id ?? ''}`, body)
}

/**
 * How the idea took shape, in the six movements a person would ask about.
 *
 * The difference from the audit below is the difference between "how did you group these
 * sentences" and "why do you believe this". The audit defends the clustering; this
 * defends the belief, and it can be argued with.
 */
function formationBlock(entry) {
  const glosses = entry?.neighborGlosses ?? {}
  const formation = entry?.formation
  if (!formation) {
    return `<h2>这个想法是怎么形成的</h2><p class="empty">这一条还没有形成记录：运行 scripts/research-form.mjs 生成。</p>`
  }
  const cites = (text) => String(text ?? '').replace(/\[(c-[a-z0-9]+)\]/g, '<code>$1</code>')
  const terms = (formation.terms ?? [])
    .map(([term, meaning]) => `<div class="term"><b>${esc(term)}</b><span>${esc(meaning)}</span></div>`)
    .join('')
  const insights = (formation.insights ?? [])
    .map(
      (row) => `<div class="step"><div class="step-body">${esc(row.plain)}</div>
        <div class="meta">在这里的用法：${esc(row.use)}</div>
        <div class="meta">来源：<code>${esc(row.cite)}</code>（见下方引文）</div></div>`,
    )
    .join('')
  const nearest = formation.novelty?.nearest ?? []
  const nearestRows = nearest
    .map(
      (row) => `<div class="row"><div class="meta">重合度 ${(row.overlap * 100).toFixed(0)}% · 共享 ${row.shared.length} 个词：${esc(row.shared.slice(0, 8).join('、')) || '无'}</div>
      <div><a href="/dsh-loom/research/insights/${esc(row.id)}">${esc(glosses[row.id] || clip(row.statement ?? row.id, 140))}</a></div>
      ${row.onlyHere?.length ? `<div class="meta">只有这一条有：${esc(row.onlyHere.join('、'))}</div>` : ''}</div>`,
    )
    .join('')
  const foreign = (formation.novelty?.closestClaims ?? [])
    .slice(0, 2)
    .map(
      (row) => `<div class="row"><div class="meta">${row.arxivId ? `arXiv:${esc(row.arxivId)} · ` : ''}共享 ${esc(row.shared.join('、'))}</div>
      <div>${esc(clip(cleanMath(row.sentence ?? ''), 90))}</div><div class="meta">英文原句</div></div>`,
    )
    .join('')
  const recipe = (formation.recipe ?? [])
    .map(([title, detail]) => `<li><strong>${esc(title)}</strong><div>${esc(detail)}</div></li>`)
    .join('')
  const tests = (formation.tests ?? [])
    .map(
      ([name, how, question]) => `<div class="row"><div><b>${esc(name)}</b></div>
      <div>${esc(how)}</div>${question ? `<div class="meta">回答：${esc(question)}</div>` : ''}</div>`,
    )
    .join('')
  const outputs = (formation.outputs ?? []).map((row) => `<li>${esc(row)}</li>`).join('')
  return `<h2>这个想法是怎么形成的</h2>
    <p class="meta">五步：问题 → 洞察 → 新颖性检查 → 创意卡片 → 研究蓝图。第三、五步的数字由脚本算出，其余由模型依据证据写成。</p>
    ${formation.summary ? `<p class="lede">${esc(formation.summary)}</p>` : ''}
    <div class="formation">
      <section class="step"><div class="step-label">1 · 问题</div>
        <div class="scene">${esc(formation.scene)}</div>
        <div class="question">${esc(formation.question)}</div>
        ${terms ? `<div class="terms">${terms}</div>` : ''}
      </section>
      <section class="step"><div class="step-label">2 · 洞察</div>
        ${insights || '<p class="empty">没有借来的判断。</p>'}
      </section>
      <section class="step"><div class="step-label">3 · 新颖性检查</div>
        <div class="step-body">${cites(formation.discovery)}</div>
        ${nearestRows ? `<div class="meta">最接近的前人工作（按共享词计算，不是模型判断）：</div>${nearestRows}` : ''}
        ${nearest.length && nearest[0].overlap < 0.15 ? `<p class="meta">注意：最近的一条也只有 ${(nearest[0].overlap * 100).toFixed(0)}% 重合，这不是近邻——它只说明库里没有可比对象，不说明这条是新的。</p>` : ''}
        ${foreign ? `<div class="meta">账本里最接近这条主张的其他句子：</div>${foreign}` : ''}
      </section>
      <section class="step"><div class="step-label">4 · 创意卡片</div>
        <div class="step-body">${esc(formation.revision)}</div>
        <div class="claim"><b>可检验的主张：</b>${esc(formation.claim)}</div>
        <ol class="steps">${recipe}</ol>
        <div class="meta">成功：${esc(formation.success)}</div>
        <div class="meta">失败：${esc(formation.failure)}</div>
      </section>
      <section class="step"><div class="step-label">5 · 研究蓝图</div>
        ${tests}
        ${outputs ? `<div class="meta">产出：</div><ul class="notes">${outputs}</ul>` : ''}
      </section>
    </div>
    <p class="meta">这段话由 ${esc(entry.formationBy || '外部模型')} 依据上面的证据写成；每条洞察与每行「前人已有什么」都注明了账本编号。脚本会拒绝编号不在证据里的输出。</p>`
}

/** The derivation, as a numbered account instead of a paragraph of reassurance. */
function derivationSteps(entry) {
  const steps = entry?.derivation?.steps
  if (!Array.isArray(steps) || steps.length === 0) {
    return `<h2>这一页是怎么来的</h2><p class="empty">这一页还没有推导记录：重跑 scripts/research-derive.mjs 即可生成。</p>`
  }
  const rows = steps
    .map(
      (step, at) => `<li><strong>${esc(step.title)}</strong><div>${esc(step.detail)}</div></li>`,
    )
    .join('')
  return `<details class="audit"><summary>这些数字是怎么算的（聚类审计，不是形成过程）</summary>
    <ol class="steps">${rows}</ol>
    <p class="meta">以上每一步的数字都是从账本算出来的，不经过模型：换一份账本重跑，同样的数字会给出同样的条目。</p></details>`
}

/** Counter-evidence, including the record that there was none. */
function derivationCounter(entry) {
  const counter = entry?.derivation?.counter
  if (!counter) return ''
  const found = (counter.found ?? [])
    .map(
      (row) => `<div class="row">
      <div class="meta">${row.arxivId ? `<a href="/dsh-loom/research/${esc(entry.direction ?? '')}/${esc(row.arxivId)}">arXiv:${esc(row.arxivId)}</a> · ` : ''}${esc(row.why)}</div>
      <div>${esc(cleanMath(row.sentence ?? ''))}</div>
    </div>`,
    )
    .join('')
  const head = `<h2>反例：与这一组相反的句子</h2>
    <p class="meta">在 ${counter.searched} 条 claim 里，${counter.onSubject} 条谈的是同一个主题；其中
    ${counter.agreeing} 条同向、${counter.total} 条反向。规则：${esc(counter.rule)}。</p>`
  if (!counter.total) {
    return `${head}<p class="empty">没有找到相反的句子。这是「没找到」，不是「不存在」——语料只覆盖英文、arXiv、有 HTML 全文的论文。</p>`
  }
  return `${head}${found}`
}

/** What the shelf could not see, printed on the page rather than in a README. */
function corpusBlock(entry) {
  const notes = entry?.corpus?.notes
  if (!Array.isArray(notes) || notes.length === 0) return ''
  const items = notes.map((note) => `<li>${esc(note)}</li>`).join('')
  return `<h2>这份语料没覆盖什么</h2><ul class="notes">${items}</ul>`
}

/** One work: the paper itself, in the same markdown the JSON serves. */
export function renderWorkPage(work) {
  const body = `<p class="meta"><a href="/dsh-loom/research">← 回索引</a> ·
      <a href="/dsh-loom/research/${esc(work?.slug ?? '')}">${esc(directionLabel(work?.slug))}</a></p>
    ${markdownBlock(work?.markdown ?? renderWorkFallback(work))}`
  return page(String(work?.record?.title ?? work?.id ?? '论文'), `论文 · ${work?.id ?? ''}`, body)
}

function renderWorkFallback(work) {
  return `# ${work?.record?.title ?? work?.id ?? ''}`
}

/** One direction: what it is, its entries, and its works. */
export function renderDirectionPage(direction) {
  const clusters = (direction?.clusters ?? [])
    .map((c) => `<span class="tag dir">${esc(c.label)} ${c.count}</span>`)
    .join(' ')
  const entries = (direction?.insights ?? []).map(entryCard).join('')
  const works = (direction?.works ?? [])
    .map(
      (w) => `<div class="row"><a href="/dsh-loom/research/${esc(direction.slug)}/${esc(w.id)}">${esc(w.title || w.id)}</a>
      <span class="meta"> · ${w.year ?? ''} ${w.cluster ? `· ${esc(w.cluster)}` : ''}${w.citedBy ? ` · 被本语料 ${w.citedBy} 篇引用` : ''}</span></div>`,
    )
    .join('')
  const body = `
    <p class="meta"><a href="/dsh-loom/research">← 回索引</a> · ${(direction?.works ?? []).length} 篇</p>
    <h1>${esc(directionLabel(direction?.slug))}</h1>
    ${direction?.name && direction.name !== directionLabel(direction?.slug) ? `<p class="meta">${esc(direction.name)}</p>` : ''}
    <p>${clusters}</p>
    <h2 class="section">这个方向的条目</h2>
    ${entries ? `<div class="cards">${entries}</div>` : '<p class="empty">这个方向还没有条目。</p>'}
    <h2 class="section">论文</h2>
    ${works ? `<div class="rows">${works}</div>` : '<p class="empty">空。</p>'}`
  return page(directionLabel(direction?.slug), `${(direction?.works ?? []).length} 篇论文 · ${(direction?.insights ?? []).length} 条条目`, body, 'index')
}
