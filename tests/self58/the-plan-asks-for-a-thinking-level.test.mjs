// The route has three dimensions, not two: which harness, which model, and how
// hard that harness is asked to think. The first two are asserted in
// a-route-names-a-provider-and-a-model; this file is about the third.
//
// The levels are not portable. cc takes low|medium|high|xhigh|max, codex takes
// minimal|low|medium|high|xhigh, and neither agy nor gcli takes one at all. A
// translator that guesses turns "the plan asked for high" into "the run lost its
// level", so the mapping is asserted on the exact argv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STAGES,
  THINKING_BY_STAGE,
  THINKING_LEVELS,
  dispatchPlan,
  normalizeEffort,
  routingTable,
  thinkingFor,
} from '../../src/dispatch/stage-plan.js';
import { armInvocation } from '../../src/dispatch/arms.js';

const on = (extra = {}) => ({
  session: {
    dispatch: {
      enabled: true,
      stages: {},
      models: {},
      ...extra,
    },
  },
});

const paths = { binary: 'C:/bin/tool.exe', baseUrl: 'http://127.0.0.1:3425' };

test('every stage has a level, and only the four known levels are accepted', () => {
  assert.deepEqual([...STAGES].sort(), Object.keys(THINKING_BY_STAGE).sort());
  for (const stage of STAGES) assert.ok(THINKING_LEVELS.includes(THINKING_BY_STAGE[stage]));
  assert.equal(normalizeEffort('HIGH'), 'high');
  assert.equal(normalizeEffort(' max '), 'max');
  assert.equal(normalizeEffort('bogus'), null);
  assert.equal(normalizeEffort(3), null);
});

test('the install may move one role without moving the others', () => {
  const config = on({ efforts: { implement: 'max' } });
  assert.deepEqual(thinkingFor('implement', config), {
    thinking: 'max',
    why: 'config: session.dispatch.efforts.implement',
  });
  assert.equal(thinkingFor('verify', config).thinking, THINKING_BY_STAGE.verify);
  assert.match(thinkingFor('verify', config).why, /defaults to medium/);
});

test('an unreadable level is ignored rather than passed to a harness', () => {
  const config = on({ efforts: { implement: 'very-hard' } });
  assert.equal(thinkingFor('implement', config).thinking, THINKING_BY_STAGE.implement);
  assert.match(thinkingFor('implement', config).why, /defaults to high/);
});

test('the plan carries the level for every role and for the dispatch itself', () => {
  const plan = dispatchPlan({ task: { id: 't1', taskKind: 'implement' }, config: on() });
  assert.equal(plan.stage, 'implement');
  assert.equal(plan.thinking, 'high');
  assert.match(plan.thinkingWhy, /defaults to high/);
  for (const entry of plan.stages) {
    assert.equal(entry.thinking, THINKING_BY_STAGE[entry.stage], entry.stage);
  }
  const table = routingTable(on());
  for (const row of table.roles) assert.equal(row.thinking, THINKING_BY_STAGE[row.role], row.role);
});

test('cc is told the level with --effort, and top is spelled max', () => {
  const high = armInvocation({ kind: 'cc', paths, model: 'group/free-group', prompt: 'p', effort: 'high' });
  const at = high.args.indexOf('--effort');
  assert.ok(at > 0, 'no --effort in ' + high.args.join(' '));
  assert.equal(high.args[at + 1], 'high');
  const top = armInvocation({ kind: 'cc', paths, prompt: 'p', effort: 'max' });
  assert.equal(top.args[top.args.indexOf('--effort') + 1], 'max');
  const none = armInvocation({ kind: 'cc', paths, prompt: 'p' });
  assert.equal(none.args.includes('--effort'), false);
});

test('codex is told through the config key, and top is spelled xhigh', () => {
  const high = armInvocation({ kind: 'codex', paths, model: 'group/free-group', prompt: 'p', effort: 'high' });
  const at = high.args.indexOf('model_reasoning_effort=high');
  assert.ok(at > 0, 'no effort key in ' + high.args.join(' '));
  assert.equal(high.args[at - 1], '-c');
  const top = armInvocation({ kind: 'codex', paths, prompt: 'p', effort: 'max' });
  assert.ok(top.args.includes('model_reasoning_effort=xhigh'));
  const none = armInvocation({ kind: 'codex', paths, prompt: 'p' });
  assert.equal(none.args.some((a) => a.startsWith('model_reasoning_effort=')), false);
});

test('an arm with no such flag is left exactly as it was', () => {
  const bare = armInvocation({ kind: 'agy', paths, prompt: 'p' });
  const asked = armInvocation({ kind: 'agy', paths, prompt: 'p', effort: 'high' });
  assert.deepEqual(asked.args, bare.args);
  const grok = armInvocation({ kind: 'grok', paths, prompt: 'p', effort: 'high' });
  assert.equal(grok.args.some((a) => /effort/i.test(a)), false);
});
