import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readCharts, writeCharts } from '../../src/dispatch/chart-data.js'

const home = mkdtempSync(join(tmpdir(), 'loom-auto-charts-'))
test.after(() => rmSync(home, { recursive: true, force: true }))

test('the page draws both boards from the cache, and says how old it is', () => {
  writeCharts(home, {
    fetchedAt: '2026-12-01T13:00:00.000Z',
    harness: { judge: 'k3', tasks: 30, rows: [{ name: 'codex', pass: 66.7, cost: 1.778, speed: 403 }] },
    model: { rows: [{ name: 'DeepSeek V4.1 Flash', index: 32.4, price: 0.97, speed: 166.6, ours: 'auto/deepseek-v4.1-flash' }] },
    errors: [],
  })
  const read = readCharts({ home, now: Date.parse('2026-12-01T13:00:01.000Z') })
  assert.equal(read.stale, false)
  assert.equal(read.harness.rows[0].pass, 66.7)
  assert.equal(read.model.rows[0].ours, 'auto/deepseek-v4.1-flash')
})

// The panel route must never fetch: two public boards plus a dozen model pages
// would hold the request open, and a panel that hangs is worse than a chart
// that says it is old. A refresh is its own action, fire-and-forget.
{
  const api = readFileSync(new URL('../../src/panel/api.js', import.meta.url), 'utf8')
  test('the panel reads the cache and never blocks on the network', () => {
    assert.match(api, /readCharts\(\{ home: dshHome\(runtime\) \}\)/, 'the payload comes from the cache')
    assert.doesNotMatch(api, /await refreshCharts/, 'the route never waits for two public sites')
    assert.match(api, /action === 'charts'/, 'refreshing is its own action')
    assert.match(api, /refreshCharts\([\s\S]{0,240}?\.then\(\(payload\) => writeCharts\(home, payload\)\)/, 'and the refresh runs detached, landing in the cache')
    assert.match(api, /charts: chartsRead/, 'the payload carries both boards')
  })

  const client = readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8')
  test('the page offers the toggle the two boards need and the refresh they may want', () => {
    assert.match(client, /'HARNESS · PASS RATE'/, 'the harness board is drawn')
    assert.match(client, /'MODEL · INTELLIGENCE INDEX'/, 'the model board is drawn')
    assert.match(client, /setMetric\(pair\[0\]\)/, 'the x axis switches between cost and speed')
    assert.match(client, /action: 'charts'/, 'and a stale cache can be refreshed from the card')
    assert.match(client, /row\.ours \? ' · 本机：'/, 'a row this install routes is named as ours')
  })
}
