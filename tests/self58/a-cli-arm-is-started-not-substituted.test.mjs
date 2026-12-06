// A CLI arm is started, not substituted.
//
// The plan names a harness; if that harness cannot start, the round must say so
// and the loop's own child must not quietly run in its place. This spec pins the
// three refusals (unset path, path that is not there, name we do not know) and
// the argv `codex` actually accepts. It used to be written against `gcli`; the
// Gemini CLI retired when Antigravity replaced it, so the same contract is
// pinned on the arm that runs today.
//
//   node tests/self58/a-cli-arm-is-started-not-substituted.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ok, done } from '../chaos/fixture.mjs'
import { CLI_ARMS, armInvocation, cliBinary, cliRoute, runViaCli } from '../../src/dispatch/arms.js'

// 0. The table names the CLIs this loop starts, and `gcli` is not one of them:
//    Antigravity replaced Gemini CLI, and an arm nobody installs is a harness
//    the page would offer and the loop would then refuse.
assert.equal(CLI_ARMS.gcli, undefined, 'Gemini CLI is retired, not merely uninstalled')
assert.equal(CLI_ARMS.codex.env, 'LOOM_CODEX_CLI')
ok('the CLI table holds the harnesses this loop still starts')

// 1. No path anywhere: the refusal names the variable to set, and the transport
//    says `cli` so a reader does not go looking for a T3 provider.
{
  const route = cliRoute('codex', { env: {}, home: '/nonexistent-home', exists: () => false })
  assert.equal(route.routable, false)
  assert.equal(route.transport, 'cli')
  assert.match(route.reason, /LOOM_CODEX_CLI/, 'the refusal names the variable to set')
  const again = cliRoute('codex', { env: {}, home: '/nonexistent-home', exists: () => false })
  assert.equal(again.routable, false, 'a missing binary is not routable')
  ok('an unset codex path is refused by name')
}

// 2. A path that points nowhere is a different refusal than one that is unset:
//    "you forgot" and "I looked and it is not there" send the reader elsewhere.
{
  const route = cliRoute('codex', { env: { LOOM_CODEX_CLI: 'C:/nope/codex.exe' }, exists: () => false })
  assert.equal(route.routable, false)
  assert.match(route.reason, /not there/)
  ok('a path that points nowhere says so')
}

// 3. Env wins over the home-relative candidate, and the route carries what the
//    runner needs: the binary, the gateway, and a parsed `cli` transport.
{
  const file = { env: { LOOM_CODEX_CLI: 'C:/ok/codex.exe' }, home: '/h', exists: () => true }
  const route = cliRoute('codex', file)
  assert.equal(route.routable, true)
  assert.equal(route.transport, 'cli')
  assert.equal(route.paths.binary, 'C:/ok/codex.exe')
  assert.equal(route.paths.baseUrl, 'http://127.0.0.1:3425', 'the CLI talks to magpie')
  const found = cliBinary('codex', { env: {}, home: '/h', exists: (p) => p.endsWith('codex.EXE') })
  assert.match(found.source, /^home:/, 'the source says it came from the home-relative install location')
  assert.match(found.source, /Codex/, 'and names the path it found, not just that it found one')
  ok('a binary that exists routes as a CLI arm with its own paths')
}

// 4. The runner's argv is the contract codex accepts: an exec, a model, a named
//    provider pointed at magpie, the sandbox, and the brief last. Getting one of
//    these wrong is a run that dies saying "provider name must not be empty".
{
  const dir = mkdtempSync(join(tmpdir(), 'loom-cli-'))
  const binary = join(dir, 'codex.exe')
  writeFileSync(binary, '// stub\n')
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
      handlers.out?.('CLI-OK\n')
      handlers.close?.(0)
    }, 0)
    return child
  }
  const run = await runViaCli({
    cwd: dir,
    prompt: 'reply with exactly: CLI-OK',
    arm: 'codex',
    model: 'auto/deepseek-v4.1-flash',
    env: { LOOM_CODEX_CLI: binary },
    home: dir,
    spawn,
  })
  assert.equal(run.ok, true)
  assert.equal(run.reply.trim(), 'CLI-OK')
  assert.equal(run.transport, 'cli')
  const call = seen[0]
  assert.equal(call.file, binary)
  assert.equal(call.args[0], 'exec')
  assert.ok(call.args.includes('model=auto/deepseek-v4.1-flash'))
  assert.ok(call.args.includes('model_provider=magpie'), 'the provider is selected')
  assert.ok(call.args.includes('model_providers.magpie.name=magpie'), 'and named -- omitting this is a startup failure')
  assert.ok(call.args.includes('model_providers.magpie.base_url=http://127.0.0.1:3425/v1'))
  assert.ok(call.args.includes('--skip-git-repo-check'))
  // The brief goes in on stdin, not in argv: a 30 KB prompt is longer than the
  // Windows command line, and the failure is `spawn ENAMETOOLONG` — no CLI starts
  // at all. `-` is how codex is told to read the prompt from stdin.
  assert.equal(call.args.at(-1), '-', 'the brief is piped, and `-` is the prompt')
  assert.equal(call.options.env.MAGPIE_GATEWAY_KEY, 'magpie', 'the key travels in the environment')
  assert.deepEqual(call.options.stdio, ['pipe', 'pipe', 'pipe'], 'stdin is written, not inherited')
  ok('the codex argv selects and names its provider, points it at the gateway and ends with the brief')
}

// 5. Output that is not an answer is a failure with the CLI's own words, not an
//    empty success: a run that printed a config error must not read as a reply.
{
  const dir = mkdtempSync(join(tmpdir(), 'loom-cli-'))
  const binary = join(dir, 'codex.exe')
  writeFileSync(binary, '// stub\n')
  const spawn = () => {
    const handlers = {}
    const child = {
      stdout: { on: (_, fn) => (handlers.out = fn) },
      stderr: { on: (_, fn) => (handlers.err = fn) },
      on: (name, fn) => (handlers[name] = fn),
      kill: () => {},
    }
    setTimeout(() => {
      handlers.out?.('')
      handlers.err?.('Error loading config.toml: provider name must not be empty\n')
      handlers.close?.(1)
    }, 0)
    return child
  }
  const run = await runViaCli({
    cwd: dir,
    prompt: 'x',
    arm: 'codex',
    env: { LOOM_CODEX_CLI: binary },
    home: dir,
    spawn,
  })
  assert.equal(run.ok, false)
  assert.match(run.error, /without an answer|no result/)
  assert.match(run.error, /provider name must not be empty/)
  ok('a run with no answer fails with the CLI output attached')
}

// 6. Codex's `armInvocation` is a pure function: the same three lines the runner
//    uses can be asserted without spawning anything.
{
  const plan = armInvocation({
    kind: 'codex',
    paths: { binary: 'C:/bin/codex.exe', baseUrl: 'http://127.0.0.1:3425' },
    model: 'auto/deepseek-v4.1-flash',
    prompt: 'reply with exactly: CLI-OK',
    key: 'magpie',
  })
  assert.equal(plan.command, 'C:/bin/codex.exe')
  assert.equal(plan.env.MAGPIE_GATEWAY_KEY, 'magpie')
  assert.equal(plan.parse('CLI-OK\n'), 'CLI-OK')
  assert.equal(plan.parse(' \n '), null, 'whitespace is not an answer')
  ok('the invocation is pure, and whitespace does not count as a reply')
}

done()
