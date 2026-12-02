// The two switches were reported as one. `rsi_control` and the prompt brief
// both read `runtime.enabled()` -- the scheduler's master switch -- and said
// nothing about Auto, so a reader had to guess that "RSI is off" also meant
// "nothing will be planned", and a reader who wanted planning alone had no way
// to be told it was already possible.
//
// They are independent on purpose:
//   RSI  = does a round get dispatched at all (the scheduler)
//   Auto = does a dispatched round hand each stage to another harness/model
// `rsi_run` spends one round with the scheduler off, so Auto never needs RSI.
//
//   node tests/self58/the-two-switches-are-independent.test.mjs

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Runtime } from '../../src/runtime/runtime.js'

const HERE = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const ROOT = join(HERE, '..', '..')
const source = (path) => readFileSync(join(ROOT, path), 'utf8')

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

// `briefForPrompt` only needs the campaign list, the switch and the settings
// file; the rest of the Runtime is noise here, and standing up a real one would
// make this a test of the host rather than of the sentence it prints.
function brief({ rsiOn, autoOn }) {
  const state = {
    id: 'demo',
    status: 'idle',
    objective: 'a campaign',
    rounds: [],
    budget: { rounds: 3, usd: 1, spentUsd: 0 },
    checkpoints: [],
    updatedAt: Date.now(),
  }
  const fake = {
    listCampaigns: () => ['demo'],
    get: () => ({ state }),
    switchState: () => ({ enabled: rsiOn, at: null, by: 'human' }),
    settingsState: () => ({ dispatch: autoOn }),
    config: { rsi: {} },
  }
  return Runtime.prototype.briefForPrompt.call(fake)
}

check('scheduler off, Auto on: the brief says both, in those words', () => {
  const text = brief({ rsiOn: false, autoOn: true })
  assert.match(text, /RSI loop is OFF/)
  assert.match(text, /Auto is ON/)
  assert.match(text, /rsi_run/)
})

check('scheduler on, Auto off: the other direction', () => {
  const text = brief({ rsiOn: true, autoOn: false })
  assert.match(text, /Active RSI campaigns/)
  assert.match(text, /Auto is OFF/)
})

check('both on, and both off, are each sayable', () => {
  assert.match(brief({ rsiOn: true, autoOn: true }), /Active RSI campaigns[\s\S]*Auto is ON/)
  assert.match(brief({ rsiOn: false, autoOn: false }), /RSI loop is OFF[\s\S]*Auto is OFF/)
})

check('the control tool reports the pair rather than one boolean', () => {
  const tools = source('src/tools/index.js')
  assert.match(tools, /switches: switchesFor\(runtime, config\)/)
  assert.match(tools, /rsi: runtime\.enabled\(\)/)
  assert.match(tools, /auto = settings && typeof settings\.dispatch === 'boolean' \? settings\.dispatch : null/)
})

check('the brief reads the settings file, not a constant', () => {
  const text = source('src/runtime/runtime.js')
  assert.match(text, /const settings = this\.settingsState\(\)/)
  assert.match(text, /Auto is ON: every round \(dispatched by the loop or spent by rsi_run\)/)
})

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exitCode = 1
