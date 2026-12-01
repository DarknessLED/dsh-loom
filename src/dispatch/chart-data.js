// The two public leaderboards the 编排 page draws, fetched once and kept on
// disk. Both sites are read the way a browser reads them: frontierharness
// publishes one JSON file per study, and Artificial Analysis embeds its model
// list in the page's Next flight payload, which has to be un-escaped before it
// can be parsed as JSON.
//
// The panel must never wait on the network, so `readCharts` answers from the
// cache and only refreshes when the cache is old; a failed refresh keeps the
// old bytes rather than blanking the chart, because a stale chart is still true
// about the day it was taken and an empty one says nothing.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const HARNESS_URL = 'https://frontierharness.org/leaderboard/eval-data.json'
export const AA_LIST_URL = 'https://artificialanalysis.ai/leaderboards/models'
export const AA_MODEL_URL = 'https://artificialanalysis.ai/models/'
export const MAX_AGE_MS = 12 * 60 * 60 * 1000

// The leaderboard names a configuration per harness; these are the four this
// plugin can start, and the names its rows carry upstream.
export const OUR_HARNESSES = {
  dsh: ['dsh-standard', 'dsh-ptc', 'dsh-creator', 'dsh-minimal'],
  cc: ['claude-code'],
  codex: ['codex'],
  agy: [],
  grok: [],
}

export const chartCachePath = (home) => join(home, 'loom', 'charts.json')

export function parseHarnessStudy(payload) {
  // `Number(null)` is 0, so a row with no pass rate would plot at the bottom of
  // the chart as a real result. It is a hole in the study, not a zero.
  const measured = (row) => row && row.pass_rate != null && Number.isFinite(Number(row.pass_rate))
  const rows = (payload && Array.isArray(payload.harnesses) ? payload.harnesses : [])
    .filter(measured)
    .map((row) => ({
      name: String(row.name),
      pass: Number((Number(row.pass_rate) * 100).toFixed(1)),
      cost: Number(Number(row.cost_per_success_normalized ?? 0).toFixed(3)),
      speed: Math.round(Number(row.median_duration_seconds ?? 0)),
      tasks: Number(row.completed ?? 0),
    }))
    .sort((a, b) => b.pass - a.pass)
  return {
    generatedAt: (payload && payload.generated_at) || null,
    judge: (payload && payload.model) || null,
    tasks: (payload && payload.overview && payload.overview.checkpoint_tasks) || null,
    rows,
  }
}

// Next ships its data as a JS string literal inside the HTML: `\\"` is a quote
// and `\\\\` is a backslash, so un-escape once and the array parses as JSON.
export function aaModelList(html) {
  const text = String(html).replace(/\\\\/g, '\\').replace(/\\"/g, '"')
  const at = text.indexOf('"initialModels":[')
  if (at < 0) return []
  const buf = text.slice(at + '"initialModels":'.length)
  let depth = 0
  let end = 0
  let inStr = false
  let esc = false
  for (let i = 0; i < buf.length; i += 1) {
    const ch = buf[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') { inStr = true; continue }
    if (ch === '[') depth += 1
    else if (ch === ']') { depth -= 1; if (depth === 0) { end = i + 1; break } }
  }
  if (!end) return []
  try {
    const parsed = JSON.parse(buf.slice(0, end))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export const aaSpeedOf = (html) => {
  const text = String(html).replace(/\\\\/g, '\\').replace(/\\"/g, '"')
  const hit = /"headline":\{"outputSpeed":([0-9.]+)/.exec(text)
  return hit ? Number(Number(hit[1]).toFixed(1)) : null
}

// Blended $/Mtoken: output tokens dominate a coding round, so the weights are
// 1:3 rather than flat. Approximation, and labelled as one on the page.
export const blendedPrice = (row) => {
  const input = Number(row.price1mInputTokens)
  const output = Number(row.price1mOutputTokens)
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null
  return Number((input * 0.25 + output * 0.75).toFixed(2))
}

export function pickModels(models, { top = 10, ours = [] } = {}) {
  const live = (Array.isArray(models) ? models : []).filter((m) => m && Number.isFinite(Number(m.intelligenceIndex)) && !m.deprecated)
  const ranked = live.slice().sort((a, b) => Number(b.intelligenceIndex) - Number(a.intelligenceIndex))
  const picked = new Map()
  for (const model of ranked.slice(0, top)) picked.set(model.id, { model, ours: null })
  const normalized = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()
  for (const slug of ours) {
    const needle = normalized(String(slug).split('/').pop())
    if (!needle) continue
    const words = needle.split(' ').filter((word) => word.length > 3)
    const match = ranked.find((model) => {
      const hay = normalized(model.shortName || model.name)
      return hay.includes(needle) || (words.length > 0 && words.every((word) => hay.includes(word)))
    })
    if (!match) continue
    if (picked.has(match.id)) {
      if (!picked.get(match.id).ours) picked.get(match.id).ours = slug
    } else {
      picked.set(match.id, { model: match, ours: slug })
    }
  }
  return Array.from(picked.values())
}

export function aaChartRows(models, { top = 10, ours = [], speedOf = () => null, limitNote = null } = {}) {
  const rows = []
  for (const { model, ours: slug } of pickModels(models, { top, ours })) {
    rows.push({
      name: model.shortName || model.name,
      creator: model.modelCreatorName || null,
      index: Number(Number(model.intelligenceIndex).toFixed(1)),
      price: blendedPrice(model),
      speed: speedOf(model) ?? null,
      ours: slug,
    })
  }
  rows.sort((a, b) => b.index - a.index)
  return { rows, note: limitNote }
}

// One fetch of each site plus the speed page of every picked model. Any single
// failure is recorded and does not take the other chart with it.
export async function refreshCharts({ fetchImpl = fetch, ours = [], top = 10, now = Date.now() } = {}) {
  const out = { fetchedAt: new Date(now).toISOString(), harness: null, model: null, errors: [] }
  try {
    const res = await fetchImpl(HARNESS_URL, { headers: { 'user-agent': 'dsh-loom' } })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    out.harness = parseHarnessStudy(await res.json())
  } catch (error) {
    out.errors.push('frontierharness: ' + String(error && error.message ? error.message : error))
  }
  try {
    const res = await fetchImpl(AA_LIST_URL, { headers: { 'user-agent': 'Mozilla/5.0' } })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const models = aaModelList(await res.text())
    const speeds = new Map()
    // Speed lives on each model's own page, and only the rows the chart draws
    // are worth fetching -- `pickModels` is the same ranking and the same
    // "ours" widening, so the x axis cannot be missing rows the y axis shows.
    for (const { model } of pickModels(models, { top, ours })) {
      const slug = model.release && model.release.slug
      if (!slug) continue
      try {
        const page = await fetchImpl(AA_MODEL_URL + slug, { headers: { 'user-agent': 'Mozilla/5.0' } })
        if (page.ok) speeds.set(model.id, aaSpeedOf(await page.text()))
      } catch {
        // A missing speed is a hole in the x axis, not a broken model row.
      }
    }
    out.model = aaChartRows(models, { top, ours, speedOf: (model) => speeds.get(model.id) ?? null })
    out.model.source = AA_LIST_URL
  } catch (error) {
    out.errors.push('artificialanalysis: ' + String(error && error.message ? error.message : error))
  }
  return out
}

export function readCharts({ home, now = Date.now(), maxAgeMs = MAX_AGE_MS, refresh = refreshCharts, options = {} } = {}) {
  const path = chartCachePath(home)
  let cached = null
  try {
    if (existsSync(path)) cached = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    cached = null
  }
  const age = cached && cached.fetchedAt ? now - Date.parse(cached.fetchedAt) : Infinity
  if (cached && Number.isFinite(age) && age < maxAgeMs) return { ...cached, stale: false, cachePath: path }
  // Synchronous callers cannot await a network round trip, so an old cache is
  // returned as-is and the refresh is left to `refreshCharts` explicitly.
  return cached ? { ...cached, stale: true, cachePath: path } : { fetchedAt: null, harness: null, model: null, errors: ['no chart cache yet'], stale: true, cachePath: path }
}

export function writeCharts(home, payload) {
  const path = chartCachePath(home)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(payload, null, 1))
  return path
}
