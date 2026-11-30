/**
 * The models this install can actually call.
 *
 * The panel used to offer exactly the three routing groups the gateway
 * advertises (`auto/…`, `group/smart-split`, `group/free-group`). Those are the
 * gateway's own Auto option; they are not the install's whole model list. On
 * this machine `~/.dsh/settings.yaml` declares sixteen models across three
 * providers, and a person choosing "which models may Auto use" means those
 * sixteen, not the three the gateway happens to label as groups.
 *
 * Reading that file needs a YAML parser the plugin does not ship, so this reads
 * the one shape the host writes: `providers:` blocks whose `models:` entries are
 * `- id: …` followed by `name: …`. Anything else in the file is ignored rather
 * than guessed at -- a catalog that invents a model is worse than a short one.
 */
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Where the host keeps the model declarations.
 *
 * Two callers pass two different homes: the loop's own home is `<dsh>/loom`,
 * whose parent is the `.dsh` directory itself, while a test passes a user home.
 * Both resolve to the same file rather than to `.dsh/.dsh/settings.yaml`.
 */
export function settingsPath(home = homedir()) {
  const base = String(home)
  return /(^|[\\/])\.dsh$/.test(base) ? join(base, 'settings.yaml') : join(base, '.dsh', 'settings.yaml')
}

const PROVIDER_LINE = /^ {4}([A-Za-z0-9_.-]+):\s*$/
const MODEL_ID = /^\s*-\s+id:\s*(.+?)\s*$/
const MODEL_NAME = /^\s+name:\s*(.+?)\s*$/
const DISPLAY_NAME = /^\s+displayName:\s*(.+?)\s*$/

/** Strip the quotes a YAML scalar may carry, and the comment after it. */
function scalar(raw) {
  let value = String(raw ?? '').trim()
  if (!value) return ''
  const hash = value.indexOf(' #')
  if (hash > 0) value = value.slice(0, hash).trim()
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  return value
}

/**
 * Every model the settings file declares, as `{slug, name, provider}`.
 *
 * One entry per slug: the same model may be declared under two providers (the
 * Responses API and the chat API), and offering it twice would let a page show
 * one of them switched off and one on for the same model.
 */
export function parseModelCatalog(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const out = []
  const seen = new Set()
  let provider = null
  let display = null
  // The indent of the `models:` line that opened the block we are inside, or
  // null when we are between providers. Models are read only inside a block, so
  // an unrelated top-level list cannot invent a model the gateway has no address
  // for.
  let modelsIndent = null
  let current = null

  const flush = () => {
    if (!current || !current.slug) return
    const slug = current.slug
    if (seen.has(slug)) return
    seen.add(slug)
    out.push({ slug, name: current.name || slug, provider: current.provider || provider || null })
  }

  for (const line of lines) {
    if (!line.trim()) continue
    const indent = line.length - line.trimStart().length
    const body = line.trim()

    // A block ends when the indentation falls back to or above the `models:`
    // line that opened it.
    if (modelsIndent !== null && indent <= modelsIndent) {
      flush()
      current = null
      modelsIndent = null
    }

    const modelsMatch = /^models:\s*$/.exec(body)
    if (modelsMatch) {
      modelsIndent = indent
      continue
    }

    if (modelsIndent === null) {
      const key = /^([A-Za-z0-9_.-]+):\s*$/.exec(body)
      if (key && key[1] !== 'providers' && indent > 0) {
        flush()
        current = null
        provider = key[1]
        display = null
        continue
      }
      const named = /^displayName:\s*(.+?)\s*$/.exec(body)
      if (named) {
        display = scalar(named[1])
        continue
      }
      continue
    }

    const idMatch = /^-\s+id:\s*(.+?)\s*$/.exec(body)
    if (idMatch) {
      flush()
      current = { slug: scalar(idMatch[1]), name: '', provider: display || provider }
      continue
    }
    const nameMatch = /^name:\s*(.+?)\s*$/.exec(body)
    if (nameMatch && current) {
      current.name = scalar(nameMatch[1])
    }
  }
  flush()
  return out.sort((a, b) => a.slug.localeCompare(b.slug))
}

/**
 * The catalog as it is on disk, cached by mtime.
 *
 * The panel polls this route every ten seconds; parsing a file of a few
 * kilobytes that often would be noise, and a stale catalog is worse than no
 * catalog only if it is stale by a lot -- the mtime is what decides.
 */
export function readModelCatalog({ home = homedir(), fs = { readFileSync, statSync } } = {}) {
  const path = settingsPath(home)
  try {
    const at = fs.statSync(path).mtimeMs
    const key = `${path}|${at}`
    if (cache.key === key) return cache.value
    const models = parseModelCatalog(fs.readFileSync(path, 'utf8'))
    const value = { models, at, error: null }
    cache.key = key
    cache.value = value
    return value
  } catch (err) {
    return { models: [], at: null, error: `the model declarations could not be read: ${String(err?.message ?? err)}` }
  }
}

const cache = { key: null, value: null }

/** Routing groups first, then the rest; the panel draws them in that order. */
export function orderedCatalog(models) {
  const isGroup = (slug) => /^(auto|group)\//.test(String(slug ?? ''))
  return [...(models ?? [])]
    .filter((model) => model && typeof model.slug === 'string' && model.slug)
    .sort((a, b) => {
      const ga = isGroup(a.slug) ? 0 : 1
      const gb = isGroup(b.slug) ? 0 : 1
      if (ga !== gb) return ga - gb
      const pa = String(a.provider ?? '')
      const pb = String(b.provider ?? '')
      if (pa !== pb) return pa.localeCompare(pb)
      return a.slug.localeCompare(b.slug)
    })
}
