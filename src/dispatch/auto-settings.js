// The Auto panel's two preferences, kept out of `settings.json` on purpose.
//
// `settings.json` holds booleans, and its writer refuses anything else so a
// hand-edited `plan: "false"` is named rather than coerced. The Auto panel needs
// a list (which harnesses a plan may name) and a word (which routing group to
// test). Putting them in the same file would mean teaching that writer two
// shapes and losing the refusal that has already caught one bad edit, so they
// live beside it instead: same directory, same atomic write, same audit line,
// one file per idea.
//
// A missing file is "never set", not "empty": the caller keeps the config
// defaults and the page shows them. An unreadable file answers `null` with the
// reason, because a broken preference file must not silently become "no
// harnesses allowed".
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ARM_NAMES } from './arms.js'
import { appendJsonl, writeJsonAtomic } from '../core/atomic.js'
import { ensureDir } from '../core/paths.js'

export const AUTO_FILE = 'auto.json'
export const AUTO_LOG = 'auto.jsonl'

/** The whole-install model plans a page may choose. `null` means "each role's intent". */
export const MODEL_PLANS = ['premium', 'balanced', 'free', null]

/**
 * The routing groups a page may switch on or off.
 *
 * Named here rather than imported from the planner on purpose: this file is read
 * on the round path, and the planner is the thing this file is allowed to
 * influence, not the other way round. `free` is spelled the same way in both
 * places because it is a gateway word, not a local choice.
 */
export const GROUP_NAMES = ['premium', 'balanced', 'free']

/**
 * Whether a planned stage may leave the loop and run on its own CLI.
 *
 * The install default is `off`, and until now the only way to change it was a
 * campaign policy key -- which means the page could say "执行：关" for months
 * with no control next to it. It is a page preference like the others, and it
 * lives here for the same reason: `settings.json` holds booleans only.
 */
export const EXECUTION_MODES = ['off', 'execute']

export function autoPath(home) {
  return join(home, AUTO_FILE)
}

export function autoLogPath(home) {
  return join(home, AUTO_LOG)
}

function cleanHarnesses(value) {
  if (!Array.isArray(value)) return null
  const named = value.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim())
  const known = named.filter((item) => ARM_NAMES.includes(item))
  // An empty list would forbid every harness including the loop's own child, so
  // it is answered as "say nothing" rather than as a decision.
  if (!known.length) return null
  return known.includes('dsh') ? [...new Set(known)] : ['dsh', ...new Set(known)]
}

function cleanGroups(value) {
  if (!Array.isArray(value)) return null
  const named = value.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim())
  const known = named.filter((item) => GROUP_NAMES.includes(item))
  // An empty list would forbid every group, which is not a narrowing of the
  // plan but its deletion; "say nothing" keeps the config the page started from.
  if (!known.length) return null
  return [...new Set(known)]
}

/**
 * The individual models a page has allowed, as slugs.
 *
 * `null` means "never said": the install may use every model it declares. An
 * empty array is the same as saying nothing, for the same reason an empty
 * harness list is: it would forbid every model, which deletes the plan instead
 * of narrowing it.
 */
function cleanExecution(value) {
  if (value === 'execute' || value === 'off') return value
  return null
}

function cleanModels(value) {
  if (!Array.isArray(value)) return null
  const named = value
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => item.trim())
  if (!named.length) return null
  return [...new Set(named)]
}

/**
 * @returns {{harnesses: string[]|null, groups: string[]|null, models: string[]|null, modelPlan: string|null,
 *   at: number|null, by: string, reason: string|null, valid: boolean}}
 */
export function readAutoSettings(home) {
  const blank = {
    harnesses: null,
    groups: null,
    models: null,
    modelPlan: null,
    execution: null,
    at: null,
    by: 'config',
    reason: 'default',
    valid: true,
  }
  try {
    const file = autoPath(home)
    if (!existsSync(file)) return blank
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    if (!raw || typeof raw !== 'object') return { ...blank, reason: 'unreadable', valid: false }
    const harnesses = cleanHarnesses(raw.harnesses)
    const groups = cleanGroups(raw.groups)
    const models = cleanModels(raw.models)
    const plan = raw.modelPlan === null || raw.modelPlan === undefined ? null : raw.modelPlan
    const modelPlan = MODEL_PLANS.includes(plan) ? plan : null
    return {
      harnesses,
      groups,
      models,
      modelPlan,
      execution: cleanExecution(raw.execution),
      at: Number.isFinite(raw.at) ? raw.at : null,
      by: typeof raw.by === 'string' ? raw.by : 'human',
      reason: typeof raw.reason === 'string' ? raw.reason : null,
      valid: raw.modelPlan === undefined || MODEL_PLANS.includes(raw.modelPlan),
    }
  } catch {
    return { ...blank, reason: 'unreadable', valid: false }
  }
}

/**
 * Merge a patch into the file, write it atomically, append one audit line.
 *
 * `harnesses` is validated against the arms this loop can actually start, and
 * `modelPlan` against the groups the gateway shows. Refusing an unknown name is
 * the point: a page that saves `codx` and then routes nothing is worse than a
 * page that says it does not know that harness.
 */
// One chip in the settings page. Kept here rather than in the route because
// the two mistakes it can make are both silent: switching on a harness nobody
// installed, and dropping `dsh` (then nothing can run the plan).
export function toggleHarness(current, arm, on) {
  const list = Array.isArray(current) ? current : []
  const name = String(arm || '')
  if (!name) throw new Error('arm is required')
  const next = on ? [...new Set([...list, name])] : list.filter((item) => item !== name)
  // cleanHarnesses answers null for 'nothing usable', which here means the
  // same thing as an empty list: the rule below still has to add dsh back.
  const kept = cleanHarnesses(next) ?? []
  // `dsh` is the one harness the loop can always start; a list without it is a
  // plan with nothing to run. The page draws that chip as disabled, and this is
  // the same rule on the receiving side.
  return kept.includes('dsh') ? kept : ['dsh', ...kept]
}

export function writeAutoSettings(home, patch, { by = 'human', reason = null, now = Date.now() } = {}) {
  const incoming = patch && typeof patch === 'object' ? patch : {}
  for (const key of Object.keys(incoming)) {
    if (!['harnesses', 'groups', 'models', 'modelPlan', 'execution'].includes(key)) {
      throw new Error(`unknown auto setting: ${key} (known: harnesses, groups, models, modelPlan, execution)`)
    }
  }
  if ('harnesses' in incoming) {
    if (!Array.isArray(incoming.harnesses)) throw new Error('auto setting "harnesses" must be an array')
    const unknown = incoming.harnesses.filter((item) => typeof item !== 'string' || !ARM_NAMES.includes(item))
    if (unknown.length) throw new Error(`unknown harness(es): ${unknown.join(', ')} (known: ${ARM_NAMES.join(', ')})`)
  }
  if ('groups' in incoming) {
    if (!Array.isArray(incoming.groups)) throw new Error('auto setting "groups" must be an array')
    const unknown = incoming.groups.filter((item) => typeof item !== 'string' || !GROUP_NAMES.includes(item))
    if (unknown.length) throw new Error(`unknown group(s): ${unknown.join(', ')} (known: ${GROUP_NAMES.join(', ')})`)
  }
  if ('models' in incoming) {
    if (!Array.isArray(incoming.models)) throw new Error('auto setting "models" must be an array')
  }
  if ('execution' in incoming && !EXECUTION_MODES.includes(incoming.execution)) {
    throw new Error(`execution must be off or execute, got ${String(incoming.execution)}`)
  }
  if ('modelPlan' in incoming && !MODEL_PLANS.includes(incoming.modelPlan)) {
    throw new Error(`modelPlan must be one of premium, balanced, free or null, got ${String(incoming.modelPlan)}`)
  }
  const prior = readAutoSettings(home)
  const next = {
    harnesses: prior.harnesses ?? ['dsh'],
    groups: prior.groups ?? null,
    models: prior.models ?? null,
    modelPlan: prior.modelPlan ?? null,
    execution: prior.execution ?? null,
    at: now,
    by,
    reason: reason ?? null,
  }
  if ('harnesses' in incoming) next.harnesses = cleanHarnesses(incoming.harnesses) ?? next.harnesses
  if ('groups' in incoming) next.groups = cleanGroups(incoming.groups)
  if ('models' in incoming) next.models = cleanModels(incoming.models)
  if ('modelPlan' in incoming) next.modelPlan = incoming.modelPlan
  if ('execution' in incoming) next.execution = cleanExecution(incoming.execution)
  ensureDir(home)
  writeJsonAtomic(autoPath(home), next)
  appendJsonl(autoLogPath(home), {
    at: now,
    by,
    reason: reason ?? null,
    patch: Object.fromEntries(Object.keys(incoming).map((key) => [key, incoming[key] ?? null])),
    state: {
      harnesses: next.harnesses,
      groups: next.groups,
      models: next.models,
      modelPlan: next.modelPlan,
      execution: next.execution,
    },
  })
  return next
}

/**
 * The config a plan should be built from, with the Auto page's preferences applied.
 *
 * Pure: the runtime calls it per round and a test calls it without a runtime. A
 * campaign's own `armExecution`/`modelPlan` still outranks this — that precedence
 * lives in the policy, not here.
 */
export function applyAutoSettings(config, auto) {
  if (!auto) return config
  const dispatch = config?.session?.dispatch
  if (!dispatch) return config
  const harnesses = auto.harnesses ?? dispatch.harnesses
  const plan = auto.modelPlan ?? dispatch.models?.plan ?? null
  const groups = narrowGroups(dispatch.models?.groups, auto.groups)
  // Which concrete models are allowed. Unlike `groups` this is not a narrowing
  // of a table the install already knows: it is the page's own list, and a role
  // that asks for something outside it has to fall through (see `modelChoiceFor`).
  const allowed = Array.isArray(auto.models) && auto.models.length ? [...new Set(auto.models)] : null
  // Execution is the one preference whose absence must not read as `off`: an
  // install-level `execute` in the config stays in force until the page says
  // otherwise, and a page that never touched the switch must not quietly undo it.
  const execution = EXECUTION_MODES.includes(auto.execution) ? auto.execution : null
  // Compare by value, not by array identity: the file always hands back a fresh
  // array, so an identity check would report a change on every round.
  const current = Array.isArray(dispatch.harnesses) ? dispatch.harnesses : null
  const sameHarnesses =
    Array.isArray(harnesses) &&
    current !== null &&
    harnesses.length === current.length &&
    harnesses.every((item, index) => item === current[index])
  // `narrowGroups` answers null when the page did not narrow anything, so the
  // "unchanged" test is "no narrowing asked for", not a comparison of tables:
  // comparing a fresh table by identity reported a change on every round.
  const sameGroups = groups === null
  const priorAllowed = Array.isArray(dispatch.models?.allowed) ? dispatch.models.allowed : null
  const sameModels =
    allowed === null ||
    (priorAllowed !== null &&
      priorAllowed.length === allowed.length &&
      priorAllowed.every((item, index) => item === allowed[index]))
  const sameExecution = execution === null || execution === dispatch.armExecution
  if (sameHarnesses && sameGroups && sameModels && sameExecution && plan === (dispatch.models?.plan ?? null)) return config
  return {
    ...config,
    session: {
      ...config.session,
      dispatch: {
        ...dispatch,
        harnesses,
        ...(execution ? { armExecution: execution } : {}),
        models: { ...dispatch.models, plan, ...(groups ? { groups } : {}), ...(allowed ? { allowed } : {}) },
      },
    },
  }
}

/**
 * The group table with the page's switches applied.
 *
 * `null` (nothing saved) keeps the table as it was. A saved list narrows it; a
 * saved list that names nothing this install offers is answered with the table
 * unchanged, because an empty table would make every role resolve to a bare
 * string and route nothing at all.
 */
function narrowGroups(table, wanted) {
  if (!Array.isArray(wanted) || !wanted.length) return null
  const base = table && typeof table === 'object' && Object.keys(table).length ? table : null
  if (!base) return null
  const kept = Object.fromEntries(Object.entries(base).filter(([name]) => wanted.includes(name)))
  return Object.keys(kept).length ? kept : null
}

/** Read the Auto preferences and fold them into a config, in one call. */
export function autoConfig(home, config, { read = readAutoSettings } = {}) {
  let auto = null
  try {
    auto = read(home)
  } catch {
    auto = null
  }
  return { config: applyAutoSettings(config, auto), auto: auto ?? readAutoSettings(home) }
}
