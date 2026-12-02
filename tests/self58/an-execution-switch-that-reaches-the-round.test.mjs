// Reading the Auto flow turned up four gaps that all pointed the same way: the
// page could describe a plan, but it could not say "run it", and two of the
// things it did say were not what the round was going to do. These checks pin
// the fixes at the two ends -- the preference reaching the config, and the
// planner refusing a harness that is allowed but not installed.
//
//   node tests/self58/an-execution-switch-that-reaches-the-round.test.mjs

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyAutoSettings,
  readAutoSettings,
  writeAutoSettings,
} from '../../src/dispatch/auto-settings.js'
import { dispatchPlan } from '../../src/dispatch/stage-plan.js'

const HERE = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const ROOT = join(HERE, '..', '..')
const source = (path) => readFileSync(join(ROOT, path), 'utf8')

const home = mkdtempSync(join(tmpdir(), 'loom-exec-'))
let failures = 0
let checks = 0
function check(name, fn) {
  checks += 1
  try {
    fn()
    console.log(`ok ${checks} - ${name}`)
  } catch (error) {
    failures += 1
    console.log(`not ok ${checks} - ${name}`)
    console.log('  ' + String(error && error.message ? error.message : error).replace(/\n/g, '\n  '))
  }
}

const CONFIG = {
  session: {
    dispatch: {
      enabled: true,
      planSource: 'static',
      armExecution: 'off',
      harnesses: ['dsh', 'cc', 'codex', 'agy'],
      routable: ['dsh', 'cc', 'codex'],
      models: { default: 'auto/deepseek-v4.1-flash', plan: 'premium', groups: { premium: 'auto/x', free: 'group/free-group' } },
    },
  },
}

check('the file remembers that the operator chose to execute', () => {
  writeAutoSettings(home, { execution: 'execute' })
  assert.equal(readAutoSettings(home).execution, 'execute')
  writeAutoSettings(home, { execution: 'off' })
  assert.equal(readAutoSettings(home).execution, 'off')
  rmSync(join(home, 'loom'), { recursive: true, force: true })
})

check('a value that is not a mode is refused instead of stored', () => {
  assert.throws(() => writeAutoSettings(home, { execution: 'sometimes' }), /execution must be off or execute/)
  rmSync(join(home, 'loom'), { recursive: true, force: true })
})

check('the preference reaches the config the round is built from', () => {
  const on = applyAutoSettings(CONFIG, { execution: 'execute' })
  assert.equal(on.session.dispatch.armExecution, 'execute')
  const off = applyAutoSettings(CONFIG, { execution: 'off' })
  assert.equal(off.session.dispatch.armExecution, 'off')
})

check('a page that never touched the switch does not undo the install', () => {
  const install = { session: { dispatch: { ...CONFIG.session.dispatch, armExecution: 'execute' } } }
  const untouched = applyAutoSettings(install, { execution: null })
  assert.equal(untouched.session.dispatch.armExecution, 'execute')
})

check('a harness that is allowed but not installed does not get named', () => {
  const out = dispatchPlan({
    task: { taskKind: 'implement' },
    config: {
      ...CONFIG,
      session: {
        dispatch: {
          ...CONFIG.session.dispatch,
          harnesses: ['dsh', 'agy'],
          stages: { implement: { harness: 'agy' } },
        },
      },
    },
    role: 'worker',
  })
  assert.equal(out.harnessWanted, 'agy')
  assert.equal(out.harness, 'dsh')
  assert.match(out.harnessNote, /allowed but not installed/)
})

check('an installed harness is named as before', () => {
  const out = dispatchPlan({
    task: { taskKind: 'implement' },
    config: {
      ...CONFIG,
      session: {
        dispatch: {
          ...CONFIG.session.dispatch,
          harnesses: ['dsh', 'codex'],
          stages: { implement: { harness: 'codex' } },
        },
      },
    },
    role: 'worker',
  })
  assert.equal(out.harness, 'codex')
  assert.equal(out.harnessNote, null)
})

check('the round hands the planner the routable list', () => {
  const round = source('src/runtime/round.js')
  assert.match(round, /routable: routableHarnesses/)
  assert.match(round, /cliRoute\(arm, \{ env: process\.env, home: homedir\(\) \}\)/)
})

check('the panel can write the mode and reports the effective one', () => {
  const api = source('src/panel/api.js')
  assert.match(api, /action === 'execution'/)
  assert.match(api, /writeAutoSettings\(runtime\.home, \{ execution: on \? 'execute' : 'off' \}/)
  assert.match(api, /execution: auto\.auto\?\.execution \?\? null/)
  assert.match(api, /armExecution: auto\.config\?\.session\?\.dispatch\?\.armExecution === 'execute'/)
})

check('the page has the switch, and re-asks when it comes back into view', () => {
  const client = source('client/index.js')
  assert.match(client, /'执行', toggle\(execOn/)
  assert.match(client, /action: 'execution', enabled: !execOn/)
  assert.equal((client.match(/addEventListener\('visibilitychange', wake\)/g) || []).length, 2)
  assert.equal((client.match(/addEventListener\('focus', wake\)/g) || []).length, 2)
})

rmSync(home, { recursive: true, force: true })
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exitCode = 1
