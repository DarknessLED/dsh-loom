// The Auto page can say which harnesses an install may start, and which group.
//
// Two decisions belong to the install rather than to any campaign: the set of
// harnesses a plan is allowed to name, and which routing group to test right
// now. Both are preferences, so they live beside `settings.json` rather than in
// it (that file holds booleans and refuses anything else). This spec pins the
// file, the refusal of a name the loop cannot start, and the routing table the
// page prints.
//   node tests/self58/a-settings-page-can-choose-harnesses.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ARM_NAMES } from '../../src/dispatch/arms.js'
import {
  applyAutoSettings,
  autoLogPath,
  readAutoSettings,
  toggleHarness,
  writeAutoSettings,
} from '../../src/dispatch/auto-settings.js'
import { MODEL_GROUPS, difficultyOf, routingTable } from '../../src/dispatch/stage-plan.js'
import { ok, done } from '../chaos/fixture.mjs'

function home() {
  return mkdtempSync(join(tmpdir(), 'loom-auto-'))
}

// 1. A home with no file says "never set", not "nothing allowed".
{
  const dir = home()
  const auto = readAutoSettings(dir)
  assert.equal(auto.harnesses, null, 'no file means the config defaults apply')
  assert.equal(auto.modelPlan, null)
  assert.equal(auto.valid, true, 'a missing file is not a broken one')
  rmSync(dir, { recursive: true, force: true })
  ok('an install with no Auto preferences keeps the configured defaults')
}

// 2. What the page writes is what the next read answers, and the loop's own
//    harness cannot be removed -- a plan that may start nothing cannot run.
{
  const dir = home()
  writeAutoSettings(dir, { harnesses: ['cc', 'codex'] }, { by: 'human:panel', reason: 'test' })
  const auto = readAutoSettings(dir)
  assert.deepEqual(auto.harnesses, ['dsh', 'cc', 'codex'], 'dsh is always allowed, because the loop is its own harness')
  assert.equal(auto.by, 'human:panel')
  const log = readFileSync(autoLogPath(dir), 'utf8').trim().split('\n')
  assert.equal(log.length, 1, 'one write, one audit line')
  assert.deepEqual(JSON.parse(log[0]).state.harnesses, ['dsh', 'cc', 'codex'])

  writeAutoSettings(dir, { harnesses: ['dsh'] }, { by: 'human:panel' })
  assert.deepEqual(readAutoSettings(dir).harnesses, ['dsh'], 'and a page may narrow it back to the loop alone')
  rmSync(dir, { recursive: true, force: true })
  ok('a page can add and remove harnesses, and dsh is never removed')
}

// 3. A typo is refused where the page saves, not at spawn time.
{
  const dir = home()
  assert.throws(() => writeAutoSettings(dir, { harnesses: ['codx'] }), /unknown harness/)
  assert.throws(() => writeAutoSettings(dir, { modelPlan: 'cheap' }), /modelPlan/)
  assert.throws(() => writeAutoSettings(dir, { harness: ['cc'] }), /unknown auto setting/)
  writeAutoSettings(dir, { modelPlan: 'free' }, { by: 'human:panel' })
  assert.equal(readAutoSettings(dir).modelPlan, 'free')
  writeAutoSettings(dir, { modelPlan: null }, { by: 'human:panel' })
  assert.equal(readAutoSettings(dir).modelPlan, null, 'and "each role decides" is a value, not an absence')
  rmSync(dir, { recursive: true, force: true })
  ok('an unknown harness or group is refused where it is saved')
}

// 4. Folding the file into a config is a pure step, and it is the step a round
//    takes -- so a page's choice reaches the next round without a restart.
{
  const config = {
    session: {
      dispatch: {
        enabled: true,
        harnesses: ['dsh', 'cc', 'codex'],
        models: { default: 'auto/deepseek-v4.1-flash', plan: null, groups: MODEL_GROUPS },
        stages: {},
      },
    },
  }
  const same = applyAutoSettings(config, { harnesses: ['dsh', 'cc', 'codex'], modelPlan: null })
  assert.equal(same, config, 'no change returns the same object, so callers can compare by identity')
  const narrowed = applyAutoSettings(config, { harnesses: ['dsh', 'cc'], modelPlan: 'free' })
  assert.deepEqual(narrowed.session.dispatch.harnesses, ['dsh', 'cc'])
  assert.equal(narrowed.session.dispatch.models.plan, 'free')
  assert.deepEqual(config.session.dispatch.harnesses, ['dsh', 'cc', 'codex'], 'and the input is not mutated')
  ok('a saved preference is folded into the config a round runs under')
}

// 5. The routing table is what the page prints: one row per role, with the
//    harness that would run it, the one measured for it, and the group.
{
  const dir = home()
  const config = {
    session: {
      dispatch: {
        enabled: true,
        harnesses: ['dsh', 'cc'],
        models: { default: 'auto/deepseek-v4.1-flash', plan: null, groups: MODEL_GROUPS, perRole: {} },
        stages: {},
      },
    },
  }
  const table = routingTable(config)
  assert.equal(table.enabled, true)
  assert.deepEqual(table.harnesses, ['dsh', 'cc'])
  assert.deepEqual(table.roles.map((row) => row.role), ['triage', 'spec', 'implement', 'verify', 'review'])
  const implement = table.roles.find((row) => row.role === 'implement')
  assert.equal(implement.harness, 'dsh', 'codex is not allowed here, so the loop runs it')
  assert.equal(implement.harnessWanted, 'codex', 'and the page can show what it would have run')
  assert.equal(implement.measuredArm, 'codex')
  assert.match(implement.harnessNote, /not one of the harnesses this install allows/)
  assert.equal(implement.model, MODEL_GROUPS.premium, 'implementation still asks for the premium group')
  const triage = table.roles.find((row) => row.role === 'triage')
  assert.equal(triage.group, 'free')
  assert.equal(table.models.premium, MODEL_GROUPS.premium)
  assert.ok(ARM_NAMES.includes(table.roles[0].harness), 'every named harness is one the loop can start')
  rmSync(dir, { recursive: true, force: true })
  ok('the page gets one row per role: harness, measured arm, group, and why')
}

// 6. Difficulty is a label for the page, not a threshold the loop branches on:
//    a declaration wins, and otherwise the size of the role list is the proxy.
{
  assert.equal(difficultyOf({ difficulty: 'hard' }, 1), 'hard', 'a declaration wins')
  assert.equal(difficultyOf({ difficulty: 'Easy' }, 5), 'easy', 'and is read case-insensitively')
  assert.equal(difficultyOf({}, 1), 'easy')
  assert.equal(difficultyOf({}, 2), 'medium')
  assert.equal(difficultyOf({}, 4), 'hard')
  assert.equal(difficultyOf({}, 5), 'hard')
  assert.equal(difficultyOf(null, 3), 'medium', 'no task at all still gets a band')
  ok('difficulty is declared when a change declares it, and otherwise follows how many roles it asks for')
}

// 7. A chip press must start from what the install allows, not from every arm
//    the loop knows: filtering the full list down turned a two-harness install
//    into a five-harness one the moment somebody turned one off.
{
  const installed = ['dsh', 'codex']
  assert.deepEqual(toggleHarness(installed, 'codex', false), ['dsh'], 'off keeps the rest as they were')
  assert.deepEqual(toggleHarness(installed, 'grok', true), ['dsh', 'codex', 'grok'], 'on adds exactly one')
  assert.deepEqual(toggleHarness(['dsh'], 'dsh', false), ['dsh'], 'dsh cannot be switched off: the plan would have nothing to run')
  assert.throws(() => toggleHarness(installed, '', true), /arm is required/)
  ok('turning one harness off does not switch on the ones nobody installed')
}

done()
