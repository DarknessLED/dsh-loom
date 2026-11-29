// A plan names a harness, and a model, and says where the stage came from.
//
// Auto's whole claim is that the loop picks *who runs* a stage and *what model*
// it runs on. That claim is only worth the words if the choice is computed from
// facts (which harnesses this loop can start, which routing group the gateway
// shows) rather than from a preference written in the file. This spec pins the
// computation and the two refusals: a harness the loop cannot start, and a name
// the install does not allow.
//   node tests/self58/a-route-names-a-provider-and-a-model.test.mjs
import assert from 'node:assert/strict'

import { ARM_NAMES, DEFAULT_ARM_MODEL, cliBinary, cliRoute } from '../../src/dispatch/arms.js'
import { MODEL_GROUPS, dispatchPlan, modelFor, stageForNode, taskKindOf } from '../../src/dispatch/stage-plan.js'
import { ok, done } from '../chaos/fixture.mjs'

const present = () => true
const absent = () => false

// 1. The arm table names the programs this loop can start, including its own.
assert.deepEqual(ARM_NAMES, ['dsh', 'cc', 'codex', 'agy', 'gcli', 'grok'])
ok('the arms are the loop itself plus the CLIs it can start')

// 2. The loop's own arm is not delegated -- and that is not a failure, it is the
//    default: the loop runs it itself.
{
  const route = cliRoute('dsh', { env: {}, exists: present })
  assert.equal(route.routable, false)
  assert.equal(route.transport, 'own')
  assert.match(route.reason, /runs this one itself/)
  ok('dsh is not delegated: the loop is its host')
}

// 3. A harness with no binary refuses, with the arm in the reason; a name the
//    loop does not know refuses differently, so a typo is not read as "not
//    installed".
{
  const nameless = cliRoute('gcli', { env: {}, exists: absent })
  assert.equal(nameless.routable, false)
  assert.match(nameless.reason, /LOOM_GCLI_BUNDLE/)

  const typo = cliRoute('codx', { env: {}, exists: present })
  assert.equal(typo.routable, false)
  assert.match(typo.reason, /not a harness this loop knows/)
  ok('a missing binary and a misspelled harness are different refusals')
}

// 4. The binary comes from the environment first, then from home-relative
//    candidates; an override must win, or a person cannot move a CLI.
{
  const viaEnv = cliBinary('codex', { env: { LOOM_CODEX_CLI: 'C:/x/codex.exe' }, home: 'C:/home', exists: present })
  assert.equal(viaEnv.binary, 'C:/x/codex.exe')
  assert.equal(viaEnv.source, 'LOOM_CODEX_CLI')
  const none = cliBinary('agy', { env: {}, home: 'C:/home', exists: absent })
  assert.equal(none.binary, null)
  ok('an arm points at the CLI the environment names, and at nothing when there is none')
}

// 5. A stage comes from the node that is dispatching when the node knows, and from
//    the task only for the worker. This is the trap a live round found: a task
//    that declared "verify" while writing code.
{
  assert.deepEqual(stageForNode('recon', { taskKind: 'implement' }), { stage: 'spec', from: 'node:recon' })
  assert.deepEqual(stageForNode('worker', { taskKind: 'review' }), { stage: 'review', from: 'taskKind' })
  assert.deepEqual(stageForNode('worker', { stage: 'verify' }), { stage: 'verify', from: 'stage' })
  assert.deepEqual(stageForNode('worker', {}), { stage: 'implement', from: 'default' })
  assert.equal(taskKindOf({ stage: 'plan' }), 'spec', 'the old name still resolves')
  assert.equal(taskKindOf({ taskKind: 'nonsense' }), 'implement', 'an unknown kind is not invented')
  ok('a node role outranks a task declaration, and an unknown kind falls back to implementation')
}

// 6. The plan carries the model and whether it may execute -- the same numbers the
//    dispatcher reads, so a printed plan cannot promise a rotation that is off.
{
  const config = {
    session: {
      dispatch: {
        enabled: true,
        armExecution: 'off',
        harnesses: ['dsh', 'cc', 'codex'],
        models: { default: DEFAULT_ARM_MODEL, perStage: { review: 'group/smart-split' } },
        stages: {},
      },
    },
  }
  const plan = dispatchPlan({ task: { id: 't', taskKind: 'review' }, config, role: 'worker' })
  assert.equal(plan.stage, 'review')
  assert.equal(plan.stageFrom, 'taskKind')
  assert.equal(plan.model, 'group/smart-split', 'the per-stage model wins')
  assert.equal(plan.execute, false, 'off is the default')
  assert.equal(plan.armTarget, 'cc')
  assert.equal(plan.measuredArm, 'cc', 'the measured arm agrees here, so the page has nothing to explain')
  assert.equal(plan.stages.find((s) => s.stage === 'implement').model, DEFAULT_ARM_MODEL)

  const eager = dispatchPlan({ task: { id: 't' }, config: { session: { dispatch: { ...config.session.dispatch, armExecution: 'execute' } } }, role: 'worker' })
  assert.equal(eager.execute, true)
  assert.equal(eager.model, DEFAULT_ARM_MODEL)
  assert.equal(modelFor('triage', config), MODEL_GROUPS.free, 'triage asks for the free group by default')
  assert.equal(modelFor('implement', config), DEFAULT_ARM_MODEL)
  ok('the plan carries its model and its execution permission')
}

// 7. An install that does not allow the measured arm still plans a harness it can
//    start, and keeps both names so the difference is readable.
{
  const config = { session: { dispatch: { enabled: true, harnesses: ['dsh'], stages: {} } } }
  const plan = dispatchPlan({ task: { id: 't', taskKind: 'implement' }, config, role: 'worker' })
  assert.equal(plan.harness, 'dsh', 'only the loop itself is allowed, so it runs the stage')
  assert.equal(plan.harnessWanted, 'codex', 'the arm it would have used is still named')
  assert.equal(plan.measuredArm, 'codex', 'and the measuring table is still readable')
  assert.match(plan.harnessNote, /not one of the harnesses this install allows/, 'the difference is explained, not hidden')
  ok('a restricted install plans what it can run, and says what it would have run otherwise')
}

done()
