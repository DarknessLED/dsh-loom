import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aaChartRows, aaModelList, aaSpeedOf, blendedPrice, parseHarnessStudy, readCharts, writeCharts, chartCachePath } from '../../src/dispatch/chart-data.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const study = {
  generated_at: '2026-08-22T16:04:57Z',
  model: 'k3',
  overview: { checkpoint_tasks: 30 },
  harnesses: [
    { name: 'codex', pass_rate: 0.667, cost_per_success_normalized: 1.7778, median_duration_seconds: 403, completed: 30 },
    { name: 'opencode', pass_rate: 0.5, cost_per_success_normalized: 0.117, median_duration_seconds: 387, completed: 30 },
    { name: 'broken', pass_rate: null, completed: 0 },
  ],
}

test('a study becomes rows sorted by pass rate, with the header it was taken under', () => {
  const out = parseHarnessStudy(study)
  assert.deepEqual(out.rows.map((row) => row.name), ['codex', 'opencode'], 'the null row is dropped, not counted as zero')
  assert.equal(out.rows[0].pass, 66.7)
  assert.equal(out.rows[0].cost, 1.778)
  assert.equal(out.generatedAt, '2026-08-22T16:04:57Z')
  assert.equal(out.judge, 'k3')
  assert.equal(out.tasks, 30, 'the page can say how many tasks the study ran')
})

// The payload lives inside a JS string literal, so every quote arrives escaped.
const flight = (models) => ({
  html: '<script>self.__next_f.push([1,"{\\"initialModels\\":' + JSON.stringify(models).replace(/"/g, '\\"') + ',\\"other\\":1}"])</script>',
})

test('the artificial-analysis list is read out of the page, un-escaped first', () => {
  const models = [
    { id: 'a', shortName: 'Alpha 1', modelCreatorName: 'A', intelligenceIndex: 40, price1mInputTokens: 1, price1mOutputTokens: 4, release: { slug: 'alpha-1' } },
    { id: 'b', shortName: 'Beta 2', modelCreatorName: 'B', intelligenceIndex: 50, price1mInputTokens: 2, price1mOutputTokens: 8, release: { slug: 'beta-2' } },
  ]
  const parsed = aaModelList(flight(models).html)
  assert.equal(parsed.length, 2)
  assert.equal(parsed[1].shortName, 'Beta 2', 'the escaped quotes came back as strings, not syntax errors')
  assert.deepEqual(aaModelList('<html>no payload here</html>'), [], 'a page without the payload is empty, not a throw')
})

test('speed is read from the model page headline, and a missing number stays null', () => {
  assert.equal(aaSpeedOf('{"headline":{"outputSpeed":63.63,"timeToFirstToken":1}}'), 63.6)
  assert.equal(aaSpeedOf('{"headline":{"timeToFirstToken":1}}'), null)
})

test('the blended price weights the output token three times the input', () => {
  assert.equal(blendedPrice({ price1mInputTokens: 1, price1mOutputTokens: 4 }), 3.25)
  assert.equal(blendedPrice({ price1mInputTokens: 1 }), null, 'half a price is not a price')
})

test('a model this install already routes is marked, and the chart still shows the leaders', () => {
  const models = []
  for (let i = 1; i <= 12; i += 1) {
    models.push({
      id: 'm' + i,
      shortName: 'Model ' + i,
      modelCreatorName: 'X',
      intelligenceIndex: 40 + i,
      price1mInputTokens: 1,
      price1mOutputTokens: 2,
      release: { slug: 'model-' + i },
    })
  }
  models.push({ id: 'ours', shortName: 'DeepSeek V4.1 Flash', modelCreatorName: 'DeepSeek', intelligenceIndex: 10, price1mInputTokens: 1, price1mOutputTokens: 2, release: { slug: 'deepseek' } })
  const out = aaChartRows(models, { top: 5, ours: ['auto/deepseek-v4.1-flash'], speedOf: () => 12.5 })
  assert.equal(out.rows.length, 6, 'the top five plus the one we route')
  const ours = out.rows.filter((row) => row.ours)[0]
  assert.equal(ours.name, 'DeepSeek V4.1 Flash')
  assert.equal(ours.ours, 'auto/deepseek-v4.1-flash')
  assert.equal(ours.speed, 12.5)
  assert.equal(out.rows[0].name, 'Model 12', 'and the ranking is by index, not by what we happen to have')
})

const dir = mkdtempSync(join(tmpdir(), 'loom-charts-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))

test('an empty cache says so rather than pretending the chart is empty data', () => {
  const read = readCharts({ home: dir })
  assert.equal(read.harness, null)
  assert.equal(read.stale, true)
  assert.match(read.errors.join(' '), /no chart cache yet/)
})

test('a fresh cache is served without a refresh, and a stale one is marked stale', () => {
  const path = writeCharts(dir, { fetchedAt: new Date(1000).toISOString(), harness: { rows: [1] }, model: null, errors: [] })
  assert.equal(path, chartCachePath(dir))
  const fresh = readCharts({ home: dir, now: 2000, maxAgeMs: 10_000 })
  assert.equal(fresh.stale, false)
  const stale = readCharts({ home: dir, now: 100_000, maxAgeMs: 10_000 })
  assert.equal(stale.stale, true)
  assert.equal(stale.harness.rows.length, 1, 'a stale chart keeps its last true reading')
})
