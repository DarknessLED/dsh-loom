// Which model group a role uses is a routing question, and a routing question is
// answered by running it twice. The install can say one group for everything; a
// campaign can say another for itself, so premium and free can be compared side
// by side on the same task instead of one after the other.
//
// The failure this guards against is a switch that looks wired but is not: a
// policy field that normalizes to null, or a config overlay that the plan never
// reads, leaves every role on the install default while the audit trail says the
// campaign asked for free.
//   node tests/self58/a-campaign-can-cross-the-model-groups.test.mjs
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'

import { baseConfig, chainSpec, makeRepo, makeRuntime, REPORT } from '../self22/fixture.mjs'
import { Dispatcher } from '../../src/dispatch/session.js'
import { DEFAULT_CONFIG } from '../../src/core/config.js'
import { MODEL_GROUPS, dispatchPlan } from '../../src/dispatch/stage-plan.js'
import { normalizePolicy, validatePolicyOverride } from '../../src/loop/policy.js'
import { runRound } from '../../src/runtime/round.js'
import { ok, done } from '../chaos/fixture.mjs'

const PROVIDERS = {
  codex: { id: 'codex', status: 'ready', enabled: true, models: ['group/smart-split', 'auto/deepseek-v4.1-flash', 'group/free-group'] },
}

const FREE_FALLBACKS = ['opencode-go/hungerg-free', 'opencode-go/hy4-flash-free']

const dispatch = (extra = {}) => ({
  session: {
    dispatch: {
      enabled: true,
      armExecution: 'off',
      models: { default: 'auto/deepseek-v4.1-flash', groups: MODEL_GROUPS, groupFallbacks: { free: FREE_FALLBACKS, premium: [] }, perRole: {}, perStage: {} },
      stages: {},
      ...extra,
    },
  },
})

ok('the free group is the one the gateway publishes', () => {
  assert.equal(MODEL_GROUPS.free, 'group/free-group')
  assert.equal(MODEL_GROUPS.premium, 'auto/deepseek-v4.1-flash')
})

// 1. The policy field survives normalization, and only its two real values do:
//    anything else falls back to whatever the install says.
{
  assert.equal(normalizePolicy({ modelPlan: 'free' }, {}).modelPlan, 'free')
  assert.equal(normalizePolicy({ modelPlan: 'premium' }, {}).modelPlan, 'premium')
  assert.equal(normalizePolicy({ modelPlan: 'cheap' }, {}).modelPlan, null)
  assert.throws(() => validatePolicyOverride({ modelPlan: 'cheap' }), /modelPlan/)
  ok('a campaign can ask for free or premium, and nothing else survives')
}

// 2. The plan actually moves: one group for every role when the campaign says so,
//    role intent when it does not. This is the difference the A/B measures.
{
  const take = (plan) => dispatchPlan({ task: { id: 't', taskKind: 'implement' }, config: dispatch({ models: { default: 'auto/deepseek-v4.1-flash', groups: MODEL_GROUPS, groupFallbacks: { free: FREE_FALLBACKS, premium: [] }, plan, perRole: {}, perStage: {} } }), role: 'worker' })
  const free = take('free')
  const install = take(null)
  assert.equal(free.model, 'group/free-group', 'free moves the implement role off premium')
  assert.deepEqual(new Set(free.stages.map((s) => s.model)), new Set(['group/free-group']), 'and moves every role')
  assert.equal(install.model, 'auto/deepseek-v4.1-flash', 'without the switch, implement keeps the premium group')
  assert.equal(install.stages.find((s) => s.stage === 'verify').model, 'group/free-group', 'verify still asks for free on its own')
  assert.deepEqual(free.modelFallbacks, FREE_FALLBACKS, 'a free plan carries its same-group fallbacks')
  assert.deepEqual(install.modelFallbacks, [], 'a premium role has none to fall back to')
  ok('the campaign switch moves every role, and the install default returns role intent')
}

// 3. Through a real round: the attempt carries the group the campaign asked for,
//    so the ledger can be read back as the A/B result rather than as a story.
{
  const dir = makeRepo()
  const made = makeRuntime({
    repo: dir,
    spec: chainSpec({ candidates: 1 }),
    tasks: [{ id: 'k', prompt: 'make it pass', taskKind: 'implement', verify: { cmd: 'exit 0' }, exec: true }],
    budget: { usd: 4, spentUsd: 0 },
  })
  const config = {
    ...baseConfig(),
    ...dispatch({
      armExecution: 'execute',
      models: { default: 'auto/deepseek-v4.1-flash', groups: MODEL_GROUPS, plan: 'free', perRole: {}, perStage: {} },
    }),
  }
  const calls = []
  const dispatcher = new Dispatcher({
    ctx: {},
    config: { ...config, session: { ...config.session, dispatch: { ...config.session.dispatch, armTransport: 't3' } } },
    providers: () => PROVIDERS,
    cliRouteFor: () => ({ routable: false, transport: 'cli', reason: 'not under test' }),
    armRun: async ({ model }) => {
      calls.push({ model })
      return { ok: true, reply: 'done', wallMs: 5 }
    },
  })
  await runRound({ runtime: made.runtime, view: made.view, config, dispatcher, log: () => {}, notify: () => {} })
  const attempt = made.runtime.events.filter((e) => e.type === 'attempt.finished').at(-1)?.data ?? null
  rmSync(dir, { recursive: true, force: true })
  assert.ok(attempt, 'the round dispatched one attempt')
  assert.equal(attempt.modelTarget, 'group/free-group', 'the campaign group reaches the child, not just the plan')
  assert.equal(attempt.armRan?.model, 'group/free-group', 'the far side is asked for the same group')
  assert.equal(calls.at(-1)?.model, 'group/free-group', 'the transport was handed the group as its model')
  ok('a campaign set to free hands that group to the child it starts')
}

done()
