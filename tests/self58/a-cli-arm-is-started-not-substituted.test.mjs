// `gcli` is Google's Gemini CLI, and T3 ships no provider for it. The arm used to
// be routable on paper and unusable in practice: the plan named it, the delegate
// found no provider, and the loop's own child ran instead. A harness that the
// table says is best for `verify` should be one the delegate can actually start,
// so it gets its own transport -- started directly, pointed at magpie.
//
// The honest half is the reason: an unset bundle path is a refusal with a name,
// not a fallback to the nearest thing that happens to be installed.
//   node tests/self58/a-cli-arm-is-started-not-substituted.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ok, done } from '../chaos/fixture.mjs'
import { armInvocation, cliRoute, cliPaths, routeFor, runViaCli, CLI_ARMS } from '../../src/dispatch/arms.js'

ok('gcli is the arm with a CLI transport, and it is the only one', () => {
  assert.deepEqual(Object.keys(CLI_ARMS), ['gcli'])
  assert.equal(CLI_ARMS.gcli.env, 'LOOM_GCLI_BUNDLE')
})

// 1. No bundle path: a refusal that says what to set, not a silent substitution.
{
  const route = cliRoute('gcli', { env: {} })
  assert.equal(route.routable, false)
  assert.equal(route.transport, 'cli')
  assert.match(route.reason, /LOOM_GCLI_BUNDLE/, 'the refusal names the variable to set')
  const fallback = routeFor('gcli', { providers: {}, env: {} })
  assert.equal(fallback.routable, false, 'a missing bundle is not routable')
  assert.match(fallback.reason, /LOOM_GCLI_BUNDLE/)
  ok('an unset bundle path is refused by name')
}

// 2. A bundle that is not on disk is a different refusal than one that is unset:
//    "you forgot" and "I looked and it is not there" send the reader elsewhere.
{
  const route = cliRoute('gcli', { env: { LOOM_GCLI_BUNDLE: 'C:/nope/gemini.js' }, exists: () => false })
  assert.equal(route.routable, false)
  assert.match(route.reason, /not there/)
  ok('a bundle path that points nowhere says so')
}

// 3. A bundle that exists routes, and the route carries the paths the runner
//    needs: node, the CLI home, and the gateway.
{
  const route = cliRoute('gcli', { env: { LOOM_GCLI_BUNDLE: 'C:/ok/gemini.js' }, exists: () => true })
  assert.equal(route.routable, true)
  assert.equal(route.transport, 'cli')
  assert.equal(route.provider, null, 'a CLI arm has no T3 provider, and must not pretend to')
  assert.equal(route.paths.baseUrl, 'http://127.0.0.1:3425')
  assert.match(route.paths.cliHome, /gemini-home$/)
  const viaRoute = routeFor('gcli', { providers: {}, env: { LOOM_GCLI_BUNDLE: 'C:/ok/gemini.js' }, exists: () => true })
  assert.equal(viaRoute.transport, 'cli', 'routeFor keeps the transport it found')
  ok('a bundle that exists routes as a CLI arm with its own paths')
}

// 4. The runner's argv is the contract the CLI actually accepts: -p prompt,
//    -m model, yolo approvals, skip trust, JSON out. Getting one wrong is a run
//    that either hangs on a trust prompt or writes nothing.
{
  const dir = mkdtempSync(join(tmpdir(), 'loom-cli-'))
  const bundle = join(dir, 'gemini.js')
  writeFileSync(bundle, '// stub\n')
  const seen = []
  const spawn = (file, args, options) => {
    seen.push({ file, args, options })
    const handlers = {}
    const child = {
      stdout: { on: (_, fn) => (handlers.out = fn) },
      stderr: { on: (_, fn) => (handlers.err = fn) },
      on: (name, fn) => (handlers[name] = fn),
      kill: () => {},
    }
    setTimeout(() => {
      handlers.out?.('{"response":"gcli answered"}\n')
      handlers.close?.(0)
    }, 0)
    return child
  }
  const run = await runViaCli({
    cwd: dir,
    prompt: 'say hello',
    arm: 'gcli',
    model: 'group/smart-split',
    env: { LOOM_GCLI_BUNDLE: bundle },
    home: dir,
    spawn,
  })
  assert.equal(run.ok, true)
  assert.equal(run.reply, 'gcli answered')
  assert.equal(run.transport, 'cli')
  const call = seen[0]
  assert.equal(call.args[0], bundle)
  assert.equal(call.args[1], '-p')
  assert.equal(call.args[2], 'say hello')
  assert.equal(call.args[3], '-m')
  assert.equal(call.args[4], 'group/smart-split')
  assert.ok(call.args.includes('--approval-mode') && call.args.includes('yolo'), 'yolo is required or the write tools stay locked')
  assert.ok(call.args.includes('--skip-trust'))
  assert.equal(call.options.env.GOOGLE_GEMINI_BASE_URL, 'http://127.0.0.1:3425', 'the CLI talks to magpie')
  assert.equal(call.options.env.GEMINI_API_KEY, 'magpie')
  assert.deepEqual(call.options.stdio, ['ignore', 'pipe', 'pipe'], 'inheriting stdin makes it die with EBADF')
  ok('the CLI runner passes the argv and environment Gemini CLI needs')
}

// 5. Output that is not JSON is a failure with the CLI's own words, not an empty
//    success: a run that printed a trust error must not read as an answer.
{
  const dir = mkdtempSync(join(tmpdir(), 'loom-cli-'))
  const bundle = join(dir, 'gemini.js')
  writeFileSync(bundle, '// stub\n')
  const spawn = () => {
    const handlers = {}
    const child = {
      stdout: { on: (_, fn) => (handlers.out = fn) },
      stderr: { on: (_, fn) => (handlers.err = fn) },
      on: (name, fn) => (handlers[name] = fn),
      kill: () => {},
    }
    setTimeout(() => {
      handlers.err?.('approval required\n')
      handlers.close?.(1)
    }, 0)
    return child
  }
  const run = await runViaCli({
    cwd: dir,
    prompt: 'x',
    arm: 'gcli',
    env: { LOOM_GCLI_BUNDLE: bundle },
    home: dir,
    spawn,
  })
  assert.equal(run.ok, false)
  assert.match(run.error, /no result/)
  assert.match(run.error, /approval required/)
  ok('a run with no JSON answer fails with the CLI output attached')
}

// 6. `cliPaths` takes the node binary from the environment, so a host that runs
//    inside Electron still starts the CLI with a real node.
{
  const paths = cliPaths({ env: { LOOM_NODE: 'C:/node/node.exe', LOOM_GCLI_HOME: 'C:/h' } })
  assert.equal(paths.node, 'C:/node/node.exe')
  assert.equal(paths.cliHome, 'C:/h')
  ok('node and the CLI home come from the environment')
}

// 7. Codex's provider has to be *named* in the same `-c` it is pointed at: an
//    unnamed provider fails at startup with "provider name must not be empty",
//    and a run that dies there looks exactly like a run that answered nothing.
{
  const plan = armInvocation({
    kind: 'codex',
    paths: { binary: 'C:/bin/codex.exe', baseUrl: 'http://127.0.0.1:3425' },
    model: 'auto/deepseek-v4.1-flash',
    prompt: 'reply with exactly: CLI-OK',
    key: 'magpie',
  })
  assert.ok(plan.args.includes('model_providers.magpie.name=magpie'), 'the provider is named')
  assert.ok(plan.args.includes('model_providers.magpie.base_url=http://127.0.0.1:3425/v1'), 'and pointed at magpie')
  assert.ok(plan.args.includes('model_provider=magpie'), 'and selected')
  assert.equal(plan.args.at(-1), 'reply with exactly: CLI-OK', 'the brief is the last argument')
  assert.equal(plan.env.MAGPIE_GATEWAY_KEY, 'magpie', 'the key travels in the environment')
  ok('the codex argv names its provider, points it at the gateway and ends with the brief')
}

done()
