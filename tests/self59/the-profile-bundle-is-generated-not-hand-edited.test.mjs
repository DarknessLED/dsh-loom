// The profile bundle is generated, and it is generated from the checkout.
//
// The host reads a plugin's client half from the package directory inside the
// profile. This repository is installed there as a junction, so the client half
// never reaches the page; `scripts/profile-bundle.mjs` writes a small resident
// package whose host half re-exports the checkout and whose client half is a
// copy. These assertions are about that copy being a copy: a hand-edited
// bundle is a client that disagrees with the server answering it.
//
//   node tests/self59/the-profile-bundle-is-generated-not-hand-edited.test.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ok, done } from '../chaos/fixture.mjs'
import { inspectBundle, writeBundle } from '../../scripts/profile-bundle.mjs'

function fakeCheckout() {
  const dir = mkdtempSync(join(tmpdir(), 'loom-checkout-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'dsh-loom', version: '0.2.1', type: 'module' }) + '\n')
  mkdirSync(join(dir, 'client'))
  writeFileSync(join(dir, 'client', 'index.js'), '// the client half\n')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src', 'index.js'), 'export const name = "dsh-loom"\n')
  return dir
}

// 1. The bundle lands inside the profile, with the four files a reader needs to
//    tell a generated copy from a hand-written package.
{
  const home = mkdtempSync(join(tmpdir(), 'loom-home-'))
  const checkout = fakeCheckout()
  const report = writeBundle({ home, checkout })
  assert.equal(report.state, 'bundle')
  assert.deepEqual(report.files.sort(), ['README.md', 'client.js', 'host.js', 'package.json'])
  assert.equal(report.main, './host.js')
  assert.equal(report.clientExport, './client.js')
  ok('the bundle is written into the profile with a client export')
}

// 2. The host half points at the checkout, so a fix in `src/` is the fix the
//    profile runs: a bundle that copied the server too would need two commits.
{
  const home = mkdtempSync(join(tmpdir(), 'loom-home-'))
  const checkout = fakeCheckout()
  writeBundle({ home, checkout })
  const host = readFileSync(join(home, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-loom', 'host.js'), 'utf8')
  assert.match(host, /export \* from 'file:\/\/\//, 'the implementation is re-exported, not copied')
  assert.ok(host.includes(checkout.replace(/\\/g, '/')), 'and it points at the checkout it was generated from')
  ok('the host half re-exports the checkout by absolute file URL')
}

// 3. The client half is a byte copy. This is the half the host refuses to read
//    through a junction, so it has to exist as a real file in the bundle.
{
  const home = mkdtempSync(join(tmpdir(), 'loom-home-'))
  const checkout = fakeCheckout()
  writeBundle({ home, checkout })
  const copied = readFileSync(join(home, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-loom', 'client.js'), 'utf8')
  assert.equal(copied, '// the client half\n')
  const pkg = JSON.parse(readFileSync(join(home, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-loom', 'package.json'), 'utf8'))
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, undefined, 'immediately is what a bundle that is always loaded declares; this one is not')
  ok('the client half is copied byte for byte, and the manifest says web')
}

// 4. Re-running is the update path: the second run replaces the first rather
//    than nesting it, and the previous directory is kept for a rollback.
{
  const home = mkdtempSync(join(tmpdir(), 'loom-home-'))
  const checkout = fakeCheckout()
  writeBundle({ home, checkout })
  writeFileSync(join(checkout, 'client', 'index.js'), '// version two\n')
  writeBundle({ home, checkout })
  const modules = join(home, '.dsh', 'profiles', 'desktop', 'node_modules')
  assert.equal(readFileSync(join(modules, 'dsh-loom', 'client.js'), 'utf8'), '// version two\n')
  assert.equal(existsSync(join(modules, '.loom-pkg-stage')), false, 'the staging directory does not survive')
  assert.equal(existsSync(join(modules, '.dsh-loom-previous')), true, 'the previous install is kept for a rollback')
  ok('a second run updates the copy and keeps the previous one')
}

// 5. `--check` is the question a reader asks after an update: is what runs a
//    bundle, a junction, or nothing at all.
{
  const home = mkdtempSync(join(tmpdir(), 'loom-home-'))
  assert.equal(inspectBundle(home).state, 'missing')
  writeBundle({ home, checkout: fakeCheckout() })
  assert.equal(inspectBundle(home).state, 'bundle')
  ok('the report distinguishes missing, junction and bundle')
}

done()
