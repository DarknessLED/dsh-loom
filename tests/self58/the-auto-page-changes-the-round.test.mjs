// The Auto page is a statement about work, not a dashboard about itself.
//
// A page that can switch three routing groups off and then let the round run on
// all three is worse than no page: the person reading it believes they narrowed
// what Auto spends money on, and the only place that difference would show up is
// the bill. This file pins the wiring: what the page saves is what the next
// round's config contains, and a role that pointed at a switched-off group falls
// through instead of handing the gateway a group's name as a model slug.
//   node tests/self58/the-auto-page-changes-the-round.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ok, done } from '../chaos/fixture.mjs'
import { MODEL_GROUPS, modelChoiceFor, modelFor } from '../../src/dispatch/stage-plan.js'
import { readAutoSettings, writeAutoSettings } from '../../src/dispatch/auto-settings.js'
import { parseModelCatalog, readModelCatalog } from '../../src/dispatch/model-catalog.js'
import { roundConfigWithSettings } from '../../src/core/settings.js'

const baseConfig = () => ({
  session: {
    dispatch: {
      enabled: true,
      armExecution: 'off',
      harnesses: ['dsh', 'codex', 'cc', 'antigravity', 'grok'],
      models: { default: 'auto/deepseek-v4.1-flash', plan: null, perRole: {}, perStage: {}, groups: { ...MODEL_GROUPS } },
    },
  },
})
const home = mkdtempSync(join(tmpdir(), 'loom-auto-'))

// 1. Nothing saved: the round still gets every group, because a missing file is
//    "never set" and not "nothing allowed".
{
  const config = roundConfigWithSettings(baseConfig(), home)
  assert.deepEqual(Object.keys(config.session.dispatch.models.groups).sort(), ['balanced', 'free', 'premium'])
  ok('with no saved preference the round keeps every group')
}

// 2. A group switched off on the page is off for the round. This is the defect
//    the page shipped with: applyAutoSettings was only called by the panel.
{
  writeAutoSettings(home, { groups: ['premium', 'free'] }, { by: 'human:test', reason: 'no balanced' })
  const config = roundConfigWithSettings(baseConfig(), home)
  const groups = Object.keys(config.session.dispatch.models.groups).sort()
  assert.deepEqual(groups, ['free', 'premium'], 'the saved narrowing reaches the round config')
  assert.equal(readAutoSettings(home).groups.includes('balanced'), false, 'and the file is what it was asked to be')
  ok('a group switched off in the page is off in the round')
}

// 3. Every group off is refused as a deletion, not obeyed: an empty table makes
//    each role resolve to a bare string that routes nothing.
{
  writeAutoSettings(home, { groups: [] })
  const config = roundConfigWithSettings(baseConfig(), home)
  assert.deepEqual(Object.keys(config.session.dispatch.models.groups).sort(), ['balanced', 'free', 'premium'])
  ok('an empty list is read as "say nothing", not as "forbid everything"')
}

// 4. A role that wants a switched-off group falls through to the next thing it
//    names. Handing the gateway the word "premium" would look like a transport
//    failure, not a page setting.
{
  writeAutoSettings(home, { groups: ['free'] })
  const config = roundConfigWithSettings(baseConfig(), home)
  const implement = modelChoiceFor('implement', config)
  assert.notEqual(implement, 'premium', 'the switched-off group is not chosen')
  assert.equal(implement, 'free', 'the next candidate that is still offered wins')
  assert.equal(modelFor('implement', config), MODEL_GROUPS.free, 'and it resolves to that group slug')
  const verify = modelChoiceFor('verify', config)
  assert.equal(verify, 'free', 'a role that already wanted the free group is unaffected')
  ok('a switched-off group makes its roles fall through instead of malfunctioning')
}

// 5. The harness whitelist narrows what a role may be given, and `dsh` is never
//    dropped: a plan with nothing to run is not a plan.
{
  writeAutoSettings(home, { harnesses: ['codex'] })
  const config = roundConfigWithSettings(baseConfig(), home)
  assert.deepEqual(config.session.dispatch.harnesses, ['dsh', 'codex'])
  ok('the harness whitelist reaches the round, with dsh kept')
}

// 6. The page's write paths exist: a harness row posts `action: 'harness'`, a
//    model row posts `action: 'model'`, and the route handles both by replacing
//    the whole list (two tabs cannot merge into a state neither showed).
{
  const client = readFileSync(new URL('../../client/index.js', import.meta.url), 'utf8')
  assert.match(client, /action: 'harness'/, 'the harness row posts its own action')
  assert.match(client, /action: 'model'/, 'the model row posts its own action')
  assert.match(client, /'conversation\.view'/, 'and the page itself is a conversation tab')
  const api = readFileSync(new URL('../../src/panel/api.js', import.meta.url), 'utf8')
  assert.match(api, /action === 'group'/, 'the route knows that action')
  assert.match(api, /allGroups/, 'and the payload lists every group, including the off ones')
  assert.match(api, /ALL_GROUPS|MODEL_GROUPS/, 'groups stay in the payload for the roles that name one')
  assert.match(api, /harnessInfo/, 'and whether each harness is on this disk')
  assert.match(api, /action === 'model'/, 'the model row posts its own action')
  assert.match(api, /catalog:/, 'and the payload carries the install\'s model catalog')
  assert.match(api, /catalogError/, 'with the reason when the catalog cannot be read')
  ok('the page can write the preferences it shows')
}

// 7. The model column is a list of models, not only of routing groups. A model
//    chosen there is what the role runs on: the group label would route nothing.
{
  writeAutoSettings(home, { models: ['opencode-go/hungerg-free'] })
  const config = roundConfigWithSettings(baseConfig(), home)
  assert.deepEqual(config.session.dispatch.models.allowed, ['opencode-go/hungerg-free'], 'the allow-list reaches the round')
  assert.equal(modelChoiceFor('implement', config), 'opencode-go/hungerg-free', 'a role takes the allowed model')
  assert.equal(modelFor('implement', config), 'opencode-go/hungerg-free', 'and it is handed over as a slug, not as a group name')
  ok('a model allowed on the page is the model the role runs on')
}

// 8. The catalog is the install's own settings file, read without a YAML
//    dependency: provider blocks, `- id:` entries, and the display name when one
//    is declared. An unreadable file reports why instead of looking empty.
{
  const text = [
    'llm-pi-ai:',
    '  providers:',
    '    magpie:',
    '      displayName: Magpie',
    '      models:',
    '        - id: auto/deepseek-v4.1-flash',
    '          name: DeepSeek v4.1 Flash',
    '    opencode-go:',
    '      models:',
    '        - id: opencode-go/hungerg-free',
    '          name: hungerg-free',
    'unrelated:',
    '  - id: not/a/provider/model',
  ].join('\n')
  const parsed = parseModelCatalog(text)
  assert.deepEqual(parsed.map((entry) => entry.slug).sort(), ['auto/deepseek-v4.1-flash', 'opencode-go/hungerg-free'], 'only provider-declared models are catalogued')
  assert.equal(parsed.find((entry) => entry.slug === 'auto/deepseek-v4.1-flash').provider, 'Magpie')
  assert.equal(parsed.some((entry) => entry.slug === 'not/a/provider/model'), false, 'an id outside a provider\'s models block is not catalogued')
  const dir = mkdtempSync(join(tmpdir(), 'loom-catalog-'))
  const file = join(dir, '.dsh', 'settings.yaml')
  mkdirSync(join(dir, '.dsh'), { recursive: true })
  writeFileSync(file, text, 'utf8')
  const read = readModelCatalog({ home: dir })
  assert.equal(read.error, null)
  assert.equal(read.models.length, 2)
  const missing = readModelCatalog({ home: join(dir, 'nowhere') })
  assert.ok(missing.error, 'a missing file says so')
  assert.deepEqual(missing.models, [])
  rmSync(dir, { recursive: true, force: true })
  ok('the catalog is read from the settings file, and its absence is explained')
}

rmSync(home, { recursive: true, force: true })
done()
