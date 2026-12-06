// Markdown, rendered where a person reads it.
//
// The pages printed their markdown inside `<pre>`: a reader saw `## 机制`,
// `**Kind.** method` and `[c-123]` as literal text. The markdown is still the
// source of truth (the panel's JSON serves the same string), so the fix is a
// renderer, not a second copy of the content.
//
// Deliberately small: headings, paragraphs, bold, italics, inline code, links,
// blockquotes, ordered and unordered lists, fenced code, and the `<sub>` spans
// the work record uses for section locators. Anything else is escaped and shown
// as text rather than guessed at — a shelf that renders nothing is better than
// one that renders something that was never written.
import { escapeHtml } from './board.js'

const esc = escapeHtml

function inline(text) {
  let out = esc(text)
  // Links first, so their brackets are not eaten by the emphasis pass.
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  out = out.replace(/&lt;sub&gt;([^&]*)&lt;\/sub&gt;/g, '<sub>$1</sub>')
  return out
}

export function renderMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n')
  const out = []
  let paragraph = []
  let list = null
  let quote = []
  let code = null

  const flushParagraph = () => {
    if (!paragraph.length) return
    out.push(`<p>${inline(paragraph.join(' '))}</p>`)
    paragraph = []
  }
  const flushList = () => {
    if (!list) return
    const tag = list.ordered ? 'ol' : 'ul'
    out.push(`<${tag}>${list.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${tag}>`)
    list = null
  }
  const flushQuote = () => {
    if (!quote.length) return
    out.push(`<blockquote>${quote.map((line) => `<p>${inline(line)}</p>`).join('')}</blockquote>`)
    quote = []
  }
  const flushAll = () => {
    flushParagraph()
    flushList()
    flushQuote()
  }

  for (const raw of lines) {
    if (code) {
      if (/^```/.test(raw)) {
        out.push(`<pre class="code"><code>${esc(code.lines.join('\n'))}</code></pre>`)
        code = null
      } else {
        code.lines.push(raw)
      }
      continue
    }
    const fence = /^```(\w*)\s*$/.exec(raw)
    if (fence) {
      flushAll()
      code = { lang: fence[1], lines: [] }
      continue
    }
    if (!raw.trim()) {
      flushAll()
      continue
    }
    // A figure is the one thing markdown's `![]()` cannot carry here: arXiv
    // captions contain parentheses, so the image syntax ends at the first `)`
    // and the page printed the caption as a link to a truncated URL.
    const figure = /^:::figure\s+(\S+)(?:\s*\|\s*(.*))?$/.exec(raw)
    if (figure) {
      flushAll()
      const caption = inline(figure[2] ?? '')
      out.push(
        `<figure class="fig"><img loading="lazy" src="${esc(figure[1])}" alt="${esc(figure[2] ?? 'figure')}">` +
          (caption ? `<figcaption>${caption}</figcaption>` : '') +
          '</figure>',
      )
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(raw)
    if (heading) {
      flushAll()
      const level = heading[1].length
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      continue
    }
    if (/^(-{3,}|\*{3,})$/.test(raw.trim())) {
      flushAll()
      out.push('<hr>')
      continue
    }
    if (/^>\s?/.test(raw)) {
      flushParagraph()
      flushList()
      quote.push(raw.replace(/^>\s?/, ''))
      continue
    }
    const ordered = /^(\d+)[.)]\s+(.*)$/.exec(raw)
    const bullet = /^[-*+]\s+(.*)$/.exec(raw)
    if (ordered || bullet) {
      flushParagraph()
      flushQuote()
      const wantOrdered = Boolean(ordered)
      if (!list || list.ordered !== wantOrdered) {
        flushList()
        list = { ordered: wantOrdered, items: [] }
      }
      list.items.push(ordered ? ordered[2] : bullet[1])
      continue
    }
    flushList()
    flushQuote()
    paragraph.push(raw.trim())
  }
  if (code) out.push(`<pre class="code"><code>${esc(code.lines.join('\n'))}</code></pre>`)
  flushAll()
  return out.join('\n')
}
