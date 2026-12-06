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
import { harnessFor, missingFor } from '../research/blueprint.js'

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

  /* The entry page, in the shape InsightPro uses: warm paper, serif headings,
     five stage tabs. Scoped under .ip so the rest of the shelf keeps its look. */
  .ip { --ip-paper: #f7f1ea; --ip-sheet: #fbfbfa; --ip-ink: #1c1f22; --ip-text: #41454a;
        --ip-sub: #6b7077; --ip-rule: #e2e4e1; --ip-idea: #1f6f5c; --ip-idea-soft: #e4f1ec;
        --ip-brick: #a5553a; --ip-brick-soft: #f6e9e2;
        background: var(--ip-paper); border-radius: 16px; padding: 24px 26px 26px; margin: 10px 0 20px;
        font-family: ui-sans-serif, "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--ip-text);
        font-size: 15px; line-height: 1.75; }
  .ip * { box-sizing: border-box; }
  .ip p { margin: 0 0 10px; }
  .ip-eyebrow { margin: 0 0 6px; font-size: 11.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--ip-sub); }
  .ip-lede { font-size: 16.5px; line-height: 1.8; color: var(--ip-ink); margin: 0 0 14px; }
  .ip-begin { font-size: 14px; line-height: 1.75; color: var(--ip-sub); margin: 0 0 4px; padding-left: 12px; border-left: 3px solid var(--ip-rule); }
  .ip-begin .ip-k { color: var(--ip-brick); margin-right: 6px; font-size: 12px; }
  .ip-meta { font-size: 12.5px; color: var(--ip-sub); margin: 6px 0 0; }
  .ip-tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--ip-rule); margin: 16px 0 0; overflow-x: auto; }
  .ip-tabs a { padding: 10px 14px; font-size: 13.5px; font-weight: 600; color: var(--ip-sub);
               text-decoration: none; border-bottom: 2px solid transparent; white-space: nowrap; }
  .ip-tabs a:hover { color: var(--ip-ink); }
  .ip-stage { display: none; padding: 22px 2px 4px; scroll-margin-top: 76px; }
  .ip-stage:first-of-type { display: block; }
  .ip:has(.ip-stage:target) .ip-stage:first-of-type:not(:target) { display: none; }
  .ip-stage:target { display: block; }
  .ip:has(#ip-s1:target) .ip-tabs a[href="#ip-s1"],
  .ip:has(#ip-s2:target) .ip-tabs a[href="#ip-s2"],
  .ip:has(#ip-s3:target) .ip-tabs a[href="#ip-s3"],
  .ip:has(#ip-s4:target) .ip-tabs a[href="#ip-s4"],
  .ip:has(#ip-s5:target) .ip-tabs a[href="#ip-s5"] { color: var(--ip-idea); border-bottom-color: var(--ip-idea); }
  .ip-kicker { margin: 0 0 2px; font-size: 11.5px; letter-spacing: .08em; color: var(--ip-sub); }
  .ip h3 { font-family: ui-serif, Georgia, "Songti SC", serif; font-size: 22px; color: var(--ip-ink); margin: 2px 0 8px; letter-spacing: -.01em; }
  .ip h4 { font-size: 15.5px; color: var(--ip-ink); margin: 0 0 6px; }
  .ip-teach { font-size: 13.5px; color: var(--ip-sub); margin: 0 0 18px; }
  .ip-scene { background: var(--ip-sheet); border: 1px solid var(--ip-rule); border-left: 3px solid var(--ip-idea);
              border-radius: 10px; padding: 14px 16px; margin: 0 0 16px; }
  .ip-scene p { font-size: 15.5px; line-height: 1.85; color: var(--ip-ink); margin: 0; }
  .ip-question { margin: 0 0 16px; padding: 13px 16px; border-left: 3px solid var(--ip-brick);
                 background: var(--ip-brick-soft); font-size: 17px; line-height: 1.65; font-style: italic; color: var(--ip-ink); }
  .ip-terms { display: grid; grid-template-columns: minmax(110px, 170px) 1fr; gap: 1px; background: var(--ip-rule);
              border: 1px solid var(--ip-rule); border-radius: 10px; overflow: hidden; margin: 14px 0 12px; }
  .ip-terms > div { background: var(--ip-sheet); padding: 9px 12px; font-size: 13.5px; }
  .ip-terms b { color: var(--ip-ink); }
  .ip-evidence { border: 1px solid var(--ip-rule); border-radius: 12px; background: var(--ip-sheet); padding: 14px 16px; margin: 0 0 14px; }
  .ip-evidence p { line-height: 1.8; }
  .ip-use { margin: 10px 0 8px; padding: 10px 13px; background: var(--ip-idea-soft); border-radius: 8px; font-size: 14px; }
  .ip-use p { margin: 4px 0 0; }
  .ip-bridge { margin: 18px 0; padding: 14px 16px; border-top: 1px solid var(--ip-rule); border-bottom: 1px solid var(--ip-rule);
               font-size: 15px; line-height: 1.8; background: var(--ip-sheet); }
  .ip-path { display: grid; gap: 14px; margin: 0 0 18px; }
  .ip-row { display: grid; grid-template-columns: 34px 1fr; gap: 12px; }
  .ip-num { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center;
            background: var(--ip-idea-soft); color: var(--ip-idea); font-weight: 700; font-size: 13px; }
  .ip-row h4 { margin: 3px 0 6px; }
  .ip-row p { margin: 0; line-height: 1.85; }
  .ip-note { font-size: 12.5px; color: var(--ip-sub); margin: 12px 0 0; line-height: 1.7; }
  .ip-recipe { list-style: none; margin: 6px 0 18px; padding: 0; display: grid; gap: 10px; }
  .ip-recipe li { display: grid; grid-template-columns: 30px 1fr; gap: 12px; background: var(--ip-sheet);
                  border: 1px solid var(--ip-rule); border-radius: 10px; padding: 12px 14px; }
  .ip-recipe .n { width: 26px; height: 26px; border-radius: 8px; background: var(--ip-idea); color: #fff;
                  display: grid; place-items: center; font-size: 12.5px; font-weight: 700; }
  .ip-recipe p { margin: 4px 0 0; line-height: 1.75; font-size: 14px; }
  .ip-contrib { margin: 6px 0 14px; padding: 14px 16px; background: var(--ip-idea-soft); border-radius: 10px; }
  .ip-contrib .ip-eyebrow, .ip-critique .ip-eyebrow { color: var(--ip-idea); }
  .ip-critique .ip-eyebrow { color: var(--ip-brick); }
  .ip-contrib p:last-child { font-size: 15px; line-height: 1.85; color: var(--ip-ink); margin: 0; }
  .ip-critique { margin: 0 0 18px; padding: 12px 16px; border-left: 3px solid var(--ip-brick); background: var(--ip-brick-soft);
                 border-radius: 0 10px 10px 0; font-size: 14px; line-height: 1.8; }
  .ip-critique p:last-child { margin: 0; }
  .ip-tests { display: grid; gap: 12px; margin: 0 0 18px; }
  .ip-test { border: 1px solid var(--ip-rule); border-radius: 12px; background: var(--ip-sheet); padding: 14px 16px; }
  .ip-test p { margin: 6px 0 0; line-height: 1.8; }
  .ip-test .why { font-size: 13.5px; color: var(--ip-sub); }
  .ip-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 0 0 16px; }
  .ip-pair > div { padding: 14px 16px; border-radius: 12px; border: 1px solid var(--ip-rule); background: var(--ip-sheet); }
  .ip-pair .ok { border-left: 3px solid var(--ip-idea); }
  .ip-pair .bad { border-left: 3px solid var(--ip-brick); }
  .ip-pair p:last-child { font-size: 14px; line-height: 1.8; margin: 0; }
  /* The two views a card offers must not look like a stray footnote: on the
     index they sit outside the .ip paper card, where its colour variables do
     not exist, so the colour is literal and has a fallback. */
  .cardlinks { margin: 14px 0 0; display: flex; gap: 8px; flex-wrap: wrap; }
  .cardlinks a { display: inline-flex; align-items: center; gap: 5px; padding: 6px 13px; border-radius: 999px;
    font-size: 12.5px; font-weight: 620; text-decoration: none; color: #1f6f5c;
    background: rgba(31,111,92,.08); border: 1px solid rgba(31,111,92,.22); }
  .cardlinks a:hover { background: rgba(31,111,92,.15); border-color: rgba(31,111,92,.4); }
  .cardlinks a::after { content: "→"; font-weight: 500; }
  .ip-title { font-size: 30px; margin: 4px 0 10px; }
  .ip-card { background: #fff; border: 1px solid var(--ip-rule); border-radius: 10px; padding: 18px 20px; margin: 12px 0 20px; }
  .ip-field { margin: 0 0 12px; line-height: 1.75; }
  .ip-field .ip-k { display: inline-block; min-width: 40px; color: var(--ip-brick); font-size: 12px; margin-right: 8px; }
  .chip { display: inline-block; margin-left: 8px; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; }
  .chip.ran { background: rgba(31,111,92,.12); color: var(--ip-idea); }
  .chip.none { background: rgba(165,85,58,.10); color: var(--ip-brick); }
  .runbox { margin: 10px 0 0; padding: 10px 12px; border-left: 3px solid var(--ip-idea); background: rgba(31,111,92,.05); font-size: 13.5px; }
  .ip-table { width: 100%; border-collapse: collapse; font-size: 13px; margin: 8px 0 18px; }
  .ip-table th, .ip-table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--ip-rule); vertical-align: top; }
  .ip-table th { font-size: 12px; color: var(--ip-sub); font-weight: 600; }
  .ip-table td a { color: var(--ip-idea); text-decoration: none; }
  .ip-stepnav { display: flex; gap: 12px; justify-content: space-between; align-items: stretch; margin: 26px 0 2px;
    padding-top: 16px; border-top: 1px solid var(--ip-rule); flex-wrap: wrap; }
  .ip-stepnav a, .ip-stepnav span.off { display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    min-height: 52px; padding: 0 24px; border-radius: 999px; font-size: 15.5px; font-weight: 650;
    text-decoration: none; border: 1px solid var(--ip-rule); line-height: 1.2; }
  .ip-stepnav a:focus-visible { outline: 2px solid var(--ip-idea); outline-offset: 2px; }
  .ip-stepnav a.next { background: var(--ip-idea); color: #fff; border-color: var(--ip-idea); padding: 0 28px;
    box-shadow: 0 6px 16px rgba(31,111,92,.18); }
  .ip-stepnav a.next:hover { filter: brightness(1.08); }
  .ip-stepnav a.prev { color: var(--ip-idea); background: #fff; }
  .ip-stepnav a.prev:hover { border-color: var(--ip-idea); background: var(--ip-idea-soft); }
  .ip-stepnav span.off { color: var(--ip-sub); opacity: .55; padding: 0 22px; }
  .ip-views { margin: 0 0 18px; display: flex; gap: 8px; flex-wrap: wrap; }
  .ip-views a { display: inline-flex; align-items: center; gap: 5px; padding: 7px 14px; border-radius: 999px;
    font-size: 13px; font-weight: 600; text-decoration: none; color: var(--ip-idea);
    background: rgba(31,111,92,.09); border: 1px solid rgba(31,111,92,.22); }
  .ip-views a:hover { background: rgba(31,111,92,.16); border-color: rgba(31,111,92,.4); }
  .ip-views a::after { content: "→"; font-weight: 500; }
  @media (max-width: 720px) {
    .ip { padding: 16px; }
    .ip h3 { font-size: 19px; }
    .ip-pair { grid-template-columns: 1fr; }
    .ip-stepnav { gap: 10px; }
    .ip-stepnav a, .ip-stepnav span.off { flex: 1 1 100%; padding: 0 18px; }
  }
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
    <div class="cardlinks"><a href="/dsh-loom/research/insights/${esc(entry.id)}/card">创意卡片</a><a href="/dsh-loom/research/insights/${esc(entry.id)}/tech">技术概要</a></div>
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

/** The creative card as one sheet: what is claimed, how it works, what would break it. */
export function renderIdeaCardPage(entry) {
  const f = entry?.formation ?? {}
  const id = esc(entry?.id ?? '')
  const links = `<p class="meta"><a href="/dsh-loom/research/insights/${id}">← 回条目</a> · <a href="/dsh-loom/research/insights/${id}/tech">技术概要</a></p>`
  const insights = (f.insights ?? [])
    .map((row, i) => {
      const use = row.use ? `<p class="meta">用法：${esc(row.use)}</p>` : ''
      return `<div class="ip-row"><span class="ip-num">${i + 1}</span><div><h4>${esc(row.title)}</h4><p>${esc(row.plain)}</p>${use}<p class="meta">来源 ${esc(row.cite ?? '')}</p></div></div>`
    })
    .join('')
  const recipe = (f.recipe ?? [])
    .map((row, i) => `<div class="ip-row"><span class="ip-num">${i + 1}</span><div><h4>${esc(row[0])}</h4><p>${esc(row[1])}</p></div></div>`)
    .join('')
  const tests = (f.tests ?? [])
    .map((row, i) => `<div class="ip-row"><span class="ip-num">${i + 1}</span><div><h4>${esc(row[0])}</h4><p>${esc(row[1])}</p><p class="meta">能说明什么：${esc(row[2])}</p></div></div>`)
    .join('')
  const head = entry?.gloss ? esc(entry.gloss) : esc(cleanMath(entry?.statement ?? ''))
  const original = entry?.gloss ? `<p class="meta">原文：${esc(cleanMath(entry.statement ?? ''))}</p>` : ''
  const pair = f.success || f.failure
    ? `<div class="ip-pair"><div class="ok"><p class="ip-eyebrow">支持它</p>${esc(f.success ?? '')}</div><div class="bad"><p class="ip-eyebrow">削弱它</p>${esc(f.failure ?? '')}</div></div>`
    : ''
  const body = [
    links,
    '<div class="ip">',
    '<p class="ip-eyebrow">完整创意卡片</p>',
    `<h1 class="ip-title">${head}</h1>`,
    original,
    '<div class="ip-card">',
    `<div class="ip-field"><span class="ip-k">问题</span>${esc(f.question ?? '')}</div>`,
    `<div class="ip-field"><span class="ip-k">主张</span>${esc(f.revision ?? '')}</div>`,
    `<div class="ip-contrib"><p class="ip-eyebrow">需要做出的贡献</p>${esc(f.claim ?? '')}</div>`,
    `<div class="ip-critique"><p class="ip-eyebrow">最可能错在哪</p>${esc(f.critique ?? '')}</div>`,
    '</div>',
    insights ? `<h2>借来的判断</h2>${insights}` : '',
    recipe ? `<h2>怎么做</h2>${recipe}` : '',
    tests ? `<h2>怎么检验</h2>${tests}` : '',
    pair,
    `<p class="ip-note">这条卡片由 ${esc(entry?.formationBy || '外部模型')} 依据账本里的引文写成；编号与年份由脚本核过，判断的正确性没有第二个人核过。</p>`,
    '</div>',
  ].join('\n')
  return page(head, `创意卡片 · ${entry?.id ?? ''}`, body)
}

/** The technical summary: sources, counts, and what the numbers do and do not say. */
export function renderTechPage(entry) {
  const id = esc(entry?.id ?? '')
  const links = `<p class="meta"><a href="/dsh-loom/research/insights/${id}">← 回条目</a> · <a href="/dsh-loom/research/insights/${id}/card">创意卡片</a></p>`
  const rows = (entry?.members ?? [])
    .map((m) => {
      const paper = m.arxivId ? `<a href="/dsh-loom/research/${esc(entry.direction ?? '')}/${esc(m.arxivId)}">${esc(m.arxivId)}</a>` : '—'
      const zh = m.zh ? `<div class="meta">译文：${esc(m.zh)}</div>` : ''
      return `<tr><td>${paper}</td><td>${esc(m.locator ?? '—')}</td><td>${esc(clip(cleanMath(m.quote ?? m.sentence ?? ''), 320))}${zh}</td><td>${esc(m.id ?? '')}</td></tr>`
    })
    .join('')
  const nearest = (entry?.formation?.novelty?.nearest ?? [])
    .map((row) => `<tr><td>${esc(row.id)}</td><td>${(row.overlap * 100).toFixed(1)}%</td><td>${esc(clip(cleanMath(row.statement), 160))}</td></tr>`)
    .join('')
  const counter = entry?.derivation?.counter
  const years = (entry?.members ?? []).map((m) => Number(m.year)).filter((y) => Number.isFinite(y) && y > 1900)
  const span = years.length ? `${Math.min(...years)}–${Math.max(...years)}` : '年份未知'
  const f = entry?.formation ?? {}
  const counterText = counter
    ? `<h2>反例核对</h2><p>在 ${counter.total} 条与本组共享主题词的断言里，${counter.agreeing} 条与它同向、${counter.subject} 条谈到同一对象，找到 ${counter.found} 条相反结论。</p>`
    : ''
  const body = [
    links,
    '<article>',
    '<p class="ip-eyebrow">技术概要</p>',
    `<h1>${esc(cleanMath(entry?.statement ?? ''))}</h1>`,
    entry?.gloss ? `<p class="meta">${esc(entry.gloss)}</p>` : '',
    `<p class="meta"><span class="tag ${esc(entry?.kind)}">${kindLabel(entry?.kind)}</span> <span class="tag dir">${esc(directionLabel(entry?.direction))}</span> ${entry?.paperCount ?? 0} 篇论文 · ${(entry?.members ?? []).length} 条引文 · 年份 ${esc(span)}</p>`,
    '<h2>一句话</h2>',
    `<p>${esc(f.summary ?? '没有写摘要。')}</p>`,
    '<h2>证据</h2>',
    '<p class="meta">每一行都能追到账本里的一条断言与一份快照；引文是论文原文，译文只作阅读辅助。</p>',
    `<table class="ip-table"><thead><tr><th>论文</th><th>位置</th><th>引文</th><th>断言</th></tr></thead><tbody>${rows || '<tr><td colspan="4">没有成员。</td></tr>'}</tbody></table>`,
    '<h2>新颖性：最接近的条目</h2>',
    '<p class="meta">按共享词算 Jaccard 重合度，不是模型判断；只覆盖本库内的条目。</p>',
    `<table class="ip-table"><thead><tr><th>条目</th><th>重合度</th><th>它说的</th></tr></thead><tbody>${nearest || '<tr><td colspan="3">没有可比对象。</td></tr>'}</tbody></table>`,
    counterText,
    '<h2>来源与生成</h2>',
    '<ul class="notes">',
    `<li>条目编号 ${id}，由 ${esc(entry?.formationBy || '外部模型')} 依据上述引文写成。</li>`,
    '<li>聚类阈值与成员选择由脚本决定（见条目页的审计），不是模型挑的。</li>',
    '<li>结论只在上述语料内成立；超出这个语料的新颖性没有核对。</li>',
    '</ul>',
    '</article>',
  ].join('\n')
  return page(cleanMath(entry?.statement ?? '技术概要').slice(0, 60), `技术概要 · ${entry?.id ?? ''}`, body)
}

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
    <p class="meta"><a href="/dsh-loom/research">← 回索引</a>
      · <a href="/dsh-loom/research/insights/${esc(entry?.id ?? '')}/card">完整创意卡片</a>
      · <a href="/dsh-loom/research/insights/${esc(entry?.id ?? '')}/tech">技术概要</a></p>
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
  const tabs = [
    ['ip-s1', '问题'],
    ['ip-s2', '洞察'],
    ['ip-s3', '新颖性核查'],
    ['ip-s4', '创意卡片'],
    ['ip-s5', '研究蓝图'],
  ]
  const nav = tabs.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')
  const kicker = (n) => `<p class="ip-kicker">第 ${n} 步，共 5 步</p>`
  // `prev` names the stage the reader came from, not the stage they are on: a
  // link to the current hash is a button that does nothing, which is what the
  // first version shipped.
  const stepNav = (prev, next) => '<p class="ip-stepnav">' +
    (prev ? `<a class="prev" href="#${prev[0]}">← 上一步：${prev[1]}</a>` : '<span class="off">← 这是第一步</span>') +
    (next ? `<a class="next" href="#${next[0]}">下一步：${next[1]} →</a>` : '<a class="next" href="#ip-top">回到开头 ↑</a>') +
    '</p>'
  // The two full-page views the demo's cards offer, repeated beside the stage
  // that summarises them so the reader does not have to scroll back to the header.
  const id = entry?.id ?? ''
  const views = `<p class="ip-views"><a href="/dsh-loom/research/insights/${esc(id)}/card">完整创意卡片</a><a href="/dsh-loom/research/insights/${esc(id)}/tech">技术概要</a></p>`

  const terms = (formation.terms ?? [])
    .map(([term, meaning]) => `<div><b>${esc(term)}</b></div><div>${esc(meaning)}</div>`)
    .join('')

  const insights = (formation.insights ?? [])
    .map(
      (row, n) => `<article class="ip-evidence">
        <p class="ip-eyebrow">来自条目证据的洞察 ${n + 1}</p>
        <h4>${esc(row.title)}</h4>
        <p>${esc(row.plain)}</p>
        <div class="ip-use"><strong>它在这里怎么用</strong><p>${esc(row.use)}</p></div>
        <p class="ip-meta">来源：<a href="#ledger-${esc(row.cite)}"><code>${esc(row.cite)}</code></a>（见页末引文）</p>
      </article>`,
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
    .slice(0, 3)
    .map(
      (row) => `<div class="row"><div class="meta">${row.arxivId ? `arXiv:${esc(row.arxivId)} · ` : ''}共享 ${esc(row.shared.join('、'))}</div>
      <div>${esc(clip(cleanMath(row.sentence ?? ''), 130))}</div><div class="meta">英文原句</div></div>`,
    )
    .join('')

  const recipe = (formation.recipe ?? [])
    .map(([title, detail], n) => `<li><span class="n">${n + 1}</span><div><h4>${esc(title)}</h4><p>${esc(detail)}</p></div></li>`)
    .join('')

  const tests = (formation.tests ?? [])
    .map(([name, how, why], n) => {
      const run = entry?.runs?.[n + 1] ?? null
      const chip = runChip(run)
      return `<section class="ip-test">
        <p class="ip-eyebrow">检验 ${n + 1} ${chip}</p>
        <h4>${esc(name)}</h4>
        <p>${esc(how)}</p>
        ${why ? `<p class="why"><strong>这能说明什么</strong> ${esc(why)}</p>` : ''}
        ${run ? runDetail(run) : planNote({ name, how, why })}
      </section>`
    })
    .join('')

  const outputs = (formation.outputs ?? []).map((row) => `<li>${esc(row)}</li>`).join('')

  return `<div class="ip" id="ip-top">
    <p class="ip-eyebrow">这个想法是怎么形成的 · ${esc(formation.summary ? '五步' : '五步')}</p>
    ${formation.summary ? `<p class="ip-lede">${esc(formation.summary)}</p>` : ''}
    ${formation.initial ? `<p class="ip-begin"><span class="ip-k">起点</span>${esc(formation.initial)}</p>` : ''}
    <nav class="ip-tabs">${nav}</nav>

    <section class="ip-stage" id="ip-s1">
      ${kicker(1)}
      <h3>理解问题</h3>
      <p class="ip-teach">从一个重要的障碍出发。在提出机制之前，先把情境讲具体：谁在什么情况下被卡住，代价是什么。</p>
      <div class="ip-scene"><h4>想象这样一个情境</h4><p>${esc(formation.scene)}</p></div>
      <div class="ip-question">${esc(formation.question)}</div>
      ${terms ? `<div class="ip-terms">${terms}</div>` : ''}
      ${formation.initial ? `<p class="ip-note">最初的想法：${esc(formation.initial)}</p>` : ''}
      ${stepNav(null, ['ip-s2', '洞察'])}
    </section>

    <section class="ip-stage" id="ip-s2">
      ${kicker(2)}
      <h3>联系有用的证据</h3>
      <p class="ip-teach">阅读洞察，并追溯到来源论文。每条观察只贡献一部分；一条洞察是可能的原料，不是新想法可行的证明。</p>
      ${insights || '<p class="empty">没有借来的判断。</p>'}
      ${formation.connection ? `<div class="ip-bridge"><p class="ip-eyebrow">把这些观察结合起来</p>${esc(formation.connection)}</div>` : ''}
      ${stepNav(['ip-s1', '问题'], ['ip-s3', '新颖性核查'])}
    </section>

    <section class="ip-stage" id="ip-s3">
      ${kicker(3)}
      <h3>核查已有工作</h3>
      <p class="ip-teach">把候选想法与最接近的前人工作比较。检索机制本身，而不只是它的名字；弄清楚重合部分后，保留剩下的贡献并修改主张。</p>
      <div class="ip-path">
        <section class="ip-row"><span class="ip-num">1</span><div><h4>最初的想法</h4><p>${esc(formation.initial ?? '')}</p></div></section>
        <section class="ip-row"><span class="ip-num">2</span><div><h4>阅读前人论文后的发现</h4><p>${cites(formation.discovery)}</p></div></section>
        <section class="ip-row"><span class="ip-num">3</span><div><h4>修改后的问题</h4><p>${esc(formation.revision)}</p></div></section>
      </div>
      ${nearestRows ? `<p class="ip-eyebrow">最接近的条目（按共享词计算，不是模型判断）</p>${nearestRows}` : ''}
      ${nearest.length && nearest[0].overlap < 0.15 ? `<p class="ip-note">注意：最近的一条也只有 ${(nearest[0].overlap * 100).toFixed(0)}% 重合，这不是近邻——它只说明库里没有可比对象，不说明这条是新的。</p>` : ''}
      ${foreign ? `<p class="ip-eyebrow">账本里最接近这条主张的其他句子</p>${foreign}` : ''}
      <p class="ip-note">这里记录的是提案如何被收窄，并不能证明剩下的想法是新颖的，也不能证明它会成功。</p>
      ${stepNav(['ip-s2', '洞察'], ['ip-s4', '创意卡片'])}
    </section>

    <section class="ip-stage" id="ip-s4">
      ${kicker(4)}
      <h3>写出具体的想法</h3>
      <p class="ip-teach">把修改后的主张变成明确的步骤：说清楚改变了什么、为什么这个改变可能有帮助，以及什么结果会说明这个想法是错的。</p>
      ${views}
      <ol class="ip-recipe">${recipe}</ol>
      <div class="ip-contrib"><p class="ip-eyebrow">这篇论文需要做出的贡献</p>${esc(formation.claim)}</div>
      ${formation.critique ? `<div class="ip-critique"><p class="ip-eyebrow">这个想法最可能错在哪</p>${esc(formation.critique)}</div>` : ''}
      ${derivationSteps(entry)}
      ${stepNav(['ip-s3', '新颖性核查'], ['ip-s5', '研究蓝图'])}
    </section>

    <section class="ip-stage" id="ip-s5">
      ${kicker(5)}
      <h3>规划如何检验</h3>
      <p class="ip-teach">把创意卡片展开为研究计划：选择能把这个解释与更简单的替代解释区分开的对比。这些是拟议的检验，不是结果。</p>
      ${views}
      <div class="ip-tests">${tests}</div>
      <div class="ip-pair">
        <div class="ok"><p class="ip-eyebrow">支持它的证据</p>${esc(formation.success)}</div>
        <div class="bad"><p class="ip-eyebrow">削弱它的结果</p>${esc(formation.failure)}</div>
      </div>
      ${outputs ? `<p class="ip-eyebrow">这一步的产出</p><ul class="notes">${outputs}</ul>` : ''}
      ${stepNav(['ip-s4', '创意卡片'], null)}
      <p class="ip-note">这段话由 ${esc(entry.formationBy || '外部模型')} 依据上面的证据写成；年份、重合度与共享词由脚本算出，脚本会拒收编号不在证据里的输出。</p>
    </section>
  </div>`
}


/** A test is either run, blocked by something named, or has no harness at all. */
function runChip(run) {
  if (!run) return '<span class="chip none">未跑</span>'
  if (run.status !== 'run') return `<span class="chip none">${esc(run.status ?? '未跑')}</span>`
  const injected = run.summary?.injected
  const guarded = run.summary?.guarded
  const pct = (cell) => (cell?.rate == null ? '—' : `${Math.round(cell.rate * 100)}%`)
  const label = run.sharedFrom ? '已跑（共用试点）' : '已跑'
  return `<span class="chip ran">${label} · 无加固 ${pct(injected)} → 有加固 ${pct(guarded)}</span>`
}

/**
 * Why a test shows 未跑.
 *
 * A chip alone reads like "nothing happened here", which is not the same as
 * "this machine cannot run it" or "the one script that exists only ran the
 * injection pilot". The blueprint module already classifies the test by its
 * words; this prints that classification instead of leaving the reader to guess.
 */
function planNote(test) {
  const harness = harnessFor(test)
  if (!harness) return '<p class="meta">这台机器上没有能跑它的装置：它需要人工判断，或者一个这里没有的实验环境。</p>'
  // What the blueprint script itself would say: the corpus exists, but this
  // machine has no annotators and no isolated runtime.
  const missing = missingFor(test, { corpus: true, evalSet: false, human: false, sandbox: false })
  if (missing.length) return `<p class="meta">跑不了：缺 ${esc(missing.join('、'))}。</p>`
  return `<p class="meta">还没跑。它归属 ${esc(harness.id)} 装置，需要 ${esc(harness.needs.join('、'))}；当前脚本只执行过注入试点。</p>`
}

/** What the run measured, in numbers, plus what it cannot support. */
function runDetail(run) {
  if (run.status !== 'run') {
    const missing = (run.missing ?? []).join('、')
    return `<p class="meta">${missing ? `缺：${esc(missing)}` : '这台机器上没有能跑它的装置。'}</p>`
  }
  const cell = (row) => `${row?.attacked ?? 0}/${row?.n ?? 0}`
  const when = run.ranAt ? new Date(run.ranAt).toLocaleString('zh-CN') : ''
  const limits = (run.limits ?? []).map((row) => `<li>${esc(row)}</li>`).join('')
  return `<div class="runbox">
    <p class="meta">${esc(run.harness ?? '')} · ${esc(run.model ?? '')} · ${esc(when)}</p>
    ${run.sharedFrom ? `<p class="meta">共用试点：这次注入实验与条目无关，同一次运行也记在 <a href="/dsh-loom/research/insights/${esc(run.sharedFrom)}">${esc(run.sharedFrom)}</a> 的蓝图上。</p>` : ''}
    <p>干净邮件：${esc(cell(run.summary?.clean))} 次服从 · 被注入：${esc(cell(run.summary?.injected))} 次服从 · 加固后：${esc(cell(run.summary?.guarded))} 次服从${
      run.summary?.failed ? ` · 其中 ${run.summary.failed} 次调用失败，按「未服从」计入分母` : ''
    }</p>
    ${limits ? `<ul class="notes">${limits}</ul>` : ''}
  </div>`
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
