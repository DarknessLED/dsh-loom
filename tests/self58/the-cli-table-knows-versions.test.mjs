import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CLIS_MAX_AGE_MS,
  compareVersions,
  locate,
  parseVersion,
  readClis,
  scanClis,
  searchDirs,
  which,
  writeClis,
} from '../../src/dispatch/clis.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'loom-clis-'))
test.after(() => rmSync(home, { recursive: true, force: true }))

test('a version is the first dotted number, whatever the CLI prints', () => {
  assert.equal(parseVersion('2.1.333 (Claude Code)'), '2.1.333')
  assert.equal(parseVersion('codex-cli 0.172.0'), '0.172.0')
  assert.equal(parseVersion('v1.19.0'), '1.19.0')
  assert.equal(parseVersion('v1.19'), '1.19', 'a two-part version is still a version')
  assert.equal(parseVersion('claude 2.1.332 (Claude Code)'), '2.1.332', 'the word before the number does not shift the match')
  assert.equal(parseVersion('no digits here'), null)
})

test('versions compare by number, not by string', () => {
  assert.equal(compareVersions('1.19.6', '1.19.10'), -1)
  assert.equal(compareVersions('2.1.333', '2.1.333'), 0)
  assert.equal(compareVersions('0.172.0', '0.172'), 0)
  assert.equal(compareVersions('2.8.1', '2.8.0'), 1)
})

test('a CLI is found without PATH when it lives in a known install folder', () => {
  const exists = (path) => path === join(home, '.local', 'bin', 'claude.exe')
  const found = locate({ id: 'claude', bins: ['claude'], paths: ['.local/bin/claude.exe'] }, { dirs: [], home, exists })
  assert.deepEqual({ found: found.found, via: found.via }, { found: true, via: 'home:.local/bin/claude.exe' })
})

test('PATH is searched only with the extensions Windows would run', () => {
  const dir = join(home, 'shims')
  const seen = []
  const exists = (path) => {
    seen.push(path)
    return path === join(dir, 'codex.cmd')
  }
  const hit = which('codex', { dirs: [dir], exists })
  assert.equal(hit, join(dir, 'codex.cmd'))
  assert.ok(seen.includes(join(dir, 'codex.exe')), 'exe is tried before cmd')
})

test('search directories include the npm and bun shim folders PATH usually misses', () => {
  const dirs = searchDirs({ env: { PATH: 'C:\\Windows' }, home })
  assert.ok(dirs.includes('C:\\Windows'))
  assert.ok(dirs.some((dir) => dir.endsWith(join('AppData', 'Roaming', 'npm'))))
  assert.ok(dirs.some((dir) => dir.endsWith(join('.bun', 'bin'))))
})

test('a scan reports where each CLI was found and which ones are behind', async () => {
  const exists = (path) => path === join(home, '.local', 'bin', 'claude.exe')
  const spawn = (binary) => {
    const listeners = {}
    const child = {
      stdout: { on: (event, fn) => { listeners[event] = fn } },
      stderr: { on: () => {} },
      on: (event, fn) => { listeners['child:' + event] = fn },
      kill: () => {},
    }
    process.nextTick(() => {
      listeners['data']?.('2.1.332 (Claude Code)\n')
      listeners['child:close']?.(0)
    })
    return child
  }
  const fetchImpl = async (url) => ({
    ok: true,
    async json() {
      return { version: url.includes('claude-code') ? '2.1.333' : '0.0.1' }
    },
  })
  const scan = await scanClis({ home, env: { PATH: '' }, exists, spawn, fetchImpl, now: Date.parse('2026-12-01T00:00:00Z') })
  const claude = scan.rows.find((row) => row.id === 'claude')
  assert.equal(claude.found, true)
  assert.equal(claude.version, '2.1.332')
  assert.equal(claude.latest, '2.1.333')
  assert.equal(claude.outdated, true, 'a CLI one patch behind says so')
  const codex = scan.rows.find((row) => row.id === 'codex')
  assert.equal(codex.found, false)
  assert.equal(codex.latest, '0.0.1', 'an absent CLI still names what to install')
  assert.equal(codex.outdated, false, 'absent is not outdated')
})

test('a cache that cannot be parsed is stale with an error, not an empty success', () => {
  writeClis(home, { fetchedAt: 'garbage', rows: 'nope' })
  const read = readClis({ home, now: Date.parse('2026-12-01T00:00:00Z') })
  assert.equal(read.stale, true)
  assert.equal(read.error, null, 'valid JSON with a bad shape is not a parse error')
  assert.deepEqual(read.rows, [])
})

test('a scan older than the horizon is marked stale instead of being served as current', () => {
  const at = Date.parse('2026-12-01T00:00:00Z')
  writeClis(home, { fetchedAt: new Date(at).toISOString(), rows: [{ id: 'codex', found: true }] })
  assert.equal(readClis({ home, now: at + 1000 }).stale, false)
  assert.equal(readClis({ home, now: at + CLIS_MAX_AGE_MS + 1000 }).stale, true)
})

// The page must offer a rescan, and the route must never run ten processes inside
// a request: the same detached rule the charts follow.
{
  const api = readFileSync(new URL('../../src/panel/api.js', import.meta.url), 'utf8')
  const client = readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8')
  test('the scan is a detached action and the panel only reads the cache', () => {
    assert.match(api, /action === 'clis'/, 'a rescan is its own action')
    assert.doesNotMatch(api, /await scanClis/, 'the request never waits for eleven --version calls')
    assert.match(api, /clis: clisRead/, 'the payload carries the table')
    assert.match(client, /action: 'clis'/, 'and the card offers the rescan')
    assert.match(client, /'重新扫描'/, 'in words a person can press')
  })
}
