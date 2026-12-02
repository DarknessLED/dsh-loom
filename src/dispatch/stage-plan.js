/**
 * Which stage a task is in, and which harness that stage gets.
 *
 * The operator asked for a second switch beside the loop's: one that plans a
 * workflow and then gives each stage the harness that suits it. On this machine
 * every model is the same family and the loop runs one harness, so the difference
 * a stage can make is *how the work is framed* and which preset the child runs
 * under -- not which model answers, and not which CLI executes. Writing it that
 * way keeps the feature honest: the plan is a list of stages with names, and
 * switching it on cannot silently promise a rotation this host cannot deliver.
 *
 * The five stages are the ones `research/harness-bench/HANDOFF.md` measured
 * against five harnesses (8 tasks x 5 harnesses, `telemetry_iso.json`). `ARMS`
 * records the arm that stage's measurement favoured *and the number that carried
 * the decision*, because a routing table without its basis is a preference
 * dressed as a finding. The arm is a declared target, not an execution: nothing
 * in this loop spawns `cc`/`codex`/`agy`/`grok` today. It is written onto the
 * attempt as `armTarget` so the day a second harness exists, the record already
 * says where this round would have gone and on what evidence.
 *
 * Off is the default and off computes nothing: `dispatchPlan` answers `null`, so
 * no downstream code can read a stage that was invented here. That is what makes
 * "byte-identical when off" a fact rather than an intention.
 *
 * Pure and dependency-free: plain objects in, plain objects out.
 */

/** The workflow this loop knows how to plan. Order is the plan's order. */
export const STAGES = ['triage', 'spec', 'implement', 'verify', 'review']

/**
 * How hard a stage is asked to think, on the harnesses that take a level.
 *
 * The third dimension of the route, after "which harness" and "which model": a
 * cheap read does not need the same effort as a patch that has to be right, and
 * paying for `high` on a grep is a cost with no reader. These are defaults, not a
 * measurement: nothing here has been benchmarked per stage the way the harness
 * column was, and `max` is only passed to harnesses that accept it.
 */
export const THINKING_LEVELS = ['low', 'medium', 'high', 'max']

/** The effort a stage is asked for when neither the install nor the page says. */
export const THINKING_BY_STAGE = {
  triage: 'low',
  spec: 'medium',
  implement: 'high',
  verify: 'medium',
  review: 'high',
}

/** A level, or null for anything that is not one of them. */
export function normalizeEffort(value) {
  if (typeof value !== 'string') return null
  const level = value.trim().toLowerCase()
  return THINKING_LEVELS.includes(level) ? level : null
}

/**
 * The effort one stage runs at, and where that answer came from.
 *
 * The install's per-role table wins over the stage default so a page can change
 * one role without moving the others; an unreadable value is ignored rather than
 * passed through, because a harness that rejects an unknown level fails the run.
 */
export function thinkingFor(stage, config) {
  const table = config?.session?.dispatch?.efforts
  const fromConfig = table && typeof table === 'object' ? normalizeEffort(table[stage]) : null
  if (fromConfig) {
    return { thinking: fromConfig, why: `config: session.dispatch.efforts.${stage}` }
  }
  const fallback = THINKING_BY_STAGE[stage] ?? 'medium'
  return { thinking: fallback, why: `${stage} defaults to ${fallback} effort` }
}

/**
 * The arm the bench favoured per stage, with the measurement behind it.
 *
 * Numbers are the ones in the handoff's §4 table (8 tasks x 5 harnesses). They are
 * directional, not an upper bound: two tasks per cell, one run each. Quoting them
 * here is not a claim that they transfer; it is a claim that this table was not
 * invented in this file.
 */
export const ARMS = {
  triage: {
    arm: 'dsh',
    why: 'fewest tool calls on this stage (56 across 8 tasks) -- triage is one model call and needs no tools',
  },
  spec: {
    arm: 'cc',
    why: 'read the most before writing (49 reads against 23-36), which is what a spec is',
  },
  implement: {
    arm: 'codex',
    why: 'fewest edit attempts (12 against 13-24), one atomic patch when a model catalog exists',
  },
  verify: {
    arm: 'codex',
    why: 'fastest of the harnesses this loop still starts; Gemini CLI won this stage in the bench (16.9s, 6 tool calls) and Antigravity replaced it, so that number is history and this harness is what will run',
  },
  review: {
    arm: 'cc',
    why: 'read-most harness again, and review is reading: agy was faster in the bench (170s against 208-259s) but it has no default install here, so a plan naming it would name a harness this machine cannot start',
  },
}

/**
 * A name this loop used to call a stage, kept as an alias so an older task or
 * campaign does not silently fall out of the plan. `plan` was the third of three
 * stages before the measured five replaced them; it means the same work `spec`
 * means now.
 */
export const STAGE_ALIASES = { plan: 'spec' }

/**
 * The stage each *chain node* works in, when the node knows better than the task.
 *
 * This is the fix for the trap a live round demonstrated: a task that declared
 * `stage: "verify"` but whose work was "change impl.txt to step:1" was filed as a
 * verifier and would have been handed a reviewer's preset to write code with. A
 * node's role is a fact about the loop; a task's declaration is a hint about the
 * work. The fact wins for the nodes that have one, and the hint only decides the
 * worker's own stage.
 */
export const NODE_STAGES = { recon: 'spec', plan: 'spec', worker: null }

/**
 * The stage a task is in, from `taskKind` (preferred) or the older `stage` field.
 *
 * Both names are accepted because campaigns already on disk wrote `stage`, and a
 * rename that silently re-files them would rewrite history. New campaigns should
 * write `taskKind`: `stage` reads like the loop's own phases, and the loop's
 * phases are not this table's stages.
 */
export function taskKindOf(task) {
  return canonicalStage(task?.taskKind) ?? canonicalStage(task?.stage) ?? 'implement'
}

/**
 * The stage this dispatch belongs to, node role first.
 *
 * `role` is the chain node ('recon', 'worker') or null for an unlabelled attempt.
 * Returns the stage and where it came from, so a record can be audited: a stage
 * that nobody declared and a stage the loop imposed are different facts.
 */
export function stageForNode(role, task) {
  const byNode = typeof role === 'string' && role in NODE_STAGES ? NODE_STAGES[role] : null
  if (byNode) return { stage: byNode, from: `node:${role}` }
  if (canonicalStage(task?.taskKind)) return { stage: canonicalStage(task.taskKind), from: 'taskKind' }
  if (canonicalStage(task?.stage)) return { stage: canonicalStage(task.stage), from: 'stage' }
  return { stage: 'implement', from: 'default' }
}

function stagesOf(config) {
  const raw = config?.session?.dispatch?.stages
  return raw && typeof raw === 'object' ? raw : {}
}

function isStage(name) {
  return typeof name === 'string' && STAGES.includes(name)
}

/** The stage a name refers to, following aliases, or null when it is not a stage. */
export function canonicalStage(name) {
  const raw = typeof name === 'string' ? name.trim() : ''
  if (!raw) return null
  const hit = isStage(raw) ? raw : STAGE_ALIASES[raw]
  return hit && isStage(hit) ? hit : null
}

/**
 * The stage a task runs in: what it declared, or implementation.
 *
 * A stage this loop does not know is not invented -- guessing it would put the
 * task in a harness nobody configured. Falling back to implementation is the
 * conservative answer: it is the stage every task is in until proven otherwise.
 */
export function stageOf(task) {
  return canonicalStage(task?.stage) ?? 'implement'
}

/** The harnesses a plan may name. `dsh` is always legal: it is the loop's own child. */
export const DEFAULT_HARNESSES = ['dsh', 'cc', 'codex', 'agy']

/** The harnesses this install allows, from config. Always contains `dsh`. */
export function allowedHarnesses(config) {
  const raw = config?.session?.dispatch?.harnesses
  const named = Array.isArray(raw) ? raw.filter((h) => typeof h === 'string' && h.trim()).map((h) => h.trim()) : []
  const list = named.length ? named : DEFAULT_HARNESSES
  return list.includes('dsh') ? list : ['dsh', ...list]
}

/**
 * The harness a stage gets: the configured one, or the stage's own name.
 *
 * A name outside `allowedHarnesses` is not honoured: the stage falls back to the
 * loop's own child and `harnessNote` says which name was refused. Silently
 * running `codex` because a stale config mentioned it is exactly the kind of
 * substitution a plan is supposed to make visible.
 */
export function harnessFor(stage, config) {
  const canonical = canonicalStage(stage)
  const entry = stagesOf(config)[canonical ?? stage]
  const named = typeof entry?.harness === 'string' ? entry.harness.trim() : ''
  // Silence means the measured arm, not the loop's own child: an install that
  // says nothing about a role has not said "keep it in house", it has said
  // nothing, and the table has an answer for that role.
  const wanted = named || armFor(canonical ?? stage).arm
  const allowed = allowedHarnesses(config)
  if (!allowed.includes(wanted)) {
    return {
      harness: 'dsh',
      wanted,
      note: `${wanted} is not one of the harnesses this install allows (${allowed.join(', ')}); the loop's own child runs this stage`,
    }
  }
  // Allowed is a preference; installed is a fact. A page may switch on `agy`
  // before the binary exists, and a plan that names it would then describe a
  // route nothing can drive -- the attempt would record `harness: 'agy'` while
  // a dsh child actually did the work. The round passes this list because only
  // it has the environment to answer `cliRoute`.
  const routable = Array.isArray(config?.session?.dispatch?.routable)
    ? config.session.dispatch.routable
    : null
  if (routable && wanted !== 'dsh' && !routable.includes(wanted)) {
    return {
      harness: 'dsh',
      wanted,
      note: `${wanted} is allowed but not installed on this machine; the loop's own child runs this stage`,
    }
  }
  return { harness: wanted, wanted, note: null }
}

/** The arm the bench measured for a stage, and why. Never null: every stage has one. */
export function armFor(stage) {
  const canonical = canonicalStage(stage) ?? 'implement'
  const hit = ARMS[canonical]
  return { arm: hit.arm, why: hit.why }
}

/** The preset a planned stage runs under, or null for "let the host decide". */
export function presetFor(plan, stage) {
  const canonical = canonicalStage(stage) ?? stage
  const hit = Array.isArray(plan?.stages) ? plan.stages.find((s) => s.stage === canonical) : null
  const preset = hit?.preset
  return typeof preset === 'string' && preset.trim() ? preset.trim() : null
}

/**
 * The named model groups this install can route through.
 *
 * A group is not a model: `auto/deepseek-v4.1-flash` is the gateway's own Auto
 * option, and `opencode-go/hungerg-free` is the free tier. Naming them here lets
 * a role say *which kind of model it wants* without hard-coding a vendor slug
 * that will be gone when the plan changes — which is exactly what has to be
 * possible once `gpt-6.2-sol` or `claude-opus-5-5` show up.
 */
export const MODEL_GROUPS = {
  premium: 'auto/deepseek-v4.1-flash',
  balanced: 'group/smart-split',
  free: 'group/free-group',
}

/** Which group a role asks for by default; measured work wants the stronger one. */
export const ROLE_MODEL_GROUPS = {
  triage: 'free',
  spec: 'premium',
  implement: 'premium',
  verify: 'free',
  review: 'premium',
}

/**
 * Resolve one named choice into `{model, group}`.
 *
 * A value that matches a key in `groups` is a group name; anything else is taken
 * as a literal model slug. Both are legitimate — the group is how a role states
 * its intent, the slug is how someone pins a vendor for one experiment — and the
 * caller must be able to tell which one it got, because a pinned slug is not
 * re-routed by the gateway.
 */
export function resolveModel(choice, config) {
  const groups = config?.session?.dispatch?.models?.groups
  const table = groups && typeof groups === 'object' ? groups : MODEL_GROUPS
  if (typeof choice !== 'string' || !choice.trim()) return { model: null, group: null }
  const name = choice.trim()
  if (typeof table[name] === 'string' && table[name].trim()) return { model: table[name].trim(), group: name }
  // The same slug written as a value is the same group seen from the other side:
  // `default: 'auto/deepseek-v4.1-flash'` is the premium group's model, and a
  // reader should not see "pinned" just because the install wrote the slug.
  const named = Object.keys(table).find((key) => typeof table[key] === 'string' && table[key].trim() === name)
  return { model: name, group: named ?? null }
}

/**
 * The model a role asks for, and the group that named it.
 *
 * Order: `perRole[role]` (a group name or a pinned slug) → `perStage[stage]`
 * (kept for installs configured before roles had models) → `default`. The
 * default is a magpie *routing group*, which is the closest thing to an Auto
 * option on this gateway: the group decides the concrete model, and the loop
 * only decides that this role wants the group. A name that is not advertised by
 * whichever provider ends up running is adjusted once, visibly, by the
 * transport.
 */
export function modelChoiceFor(stage, config) {
  const models = config?.session?.dispatch?.models
  const canonical = canonicalStage(stage) ?? stage
  // Any group the install actually offers, not just the two the A/B was first
  // written for: `balanced` is the gateway's own split and was silently ignored
  // because this line listed its siblings by name.
  const table = models?.groups && typeof models.groups === 'object' ? models.groups : MODEL_GROUPS
  const offered = Object.keys(table)
  // A page may switch a group off, which narrows `table`. A role that names a
  // switched-off group must fall through to the next thing it names rather than
  // hand the gateway the word "premium" as if it were a model slug -- that is
  // the difference between "this group is off" and "this group is a model".
  const switchedOff = new Set(
    Object.entries(MODEL_GROUPS)
      .filter(([name]) => !offered.includes(name))
      .map(([, slug]) => slug),
  )
  // The page can also allow a set of concrete models -- not only the gateway's
  // routing groups. A role whose preference is not in that list has to fall
  // through, exactly like a switched-off group: sending the gateway a slug the
  // person removed is the failure this check exists to prevent.
  const allowed = Array.isArray(models?.allowed) && models.allowed.length ? new Set(models.allowed) : null
  const slugOf = (name) => {
    if (Object.prototype.hasOwnProperty.call(MODEL_GROUPS, name) && Object.prototype.hasOwnProperty.call(table, name)) {
      return table[name]
    }
    if (Object.prototype.hasOwnProperty.call(table, name)) return table[name]
    return name
  }
  const usable = (choice) => {
    if (typeof choice !== 'string' || !choice.trim()) return false
    const name = choice.trim()
    if (allowed && !allowed.has(String(slugOf(name)))) return false
    // A group name is usable only while the page still offers that group. The
    // gateway would take "premium" as a model slug and answer with an unknown
    // model, which reads as a transport failure rather than a switched-off
    // group -- so the fall-through has to happen here.
    if (Object.prototype.hasOwnProperty.call(MODEL_GROUPS, name)) {
      return Object.prototype.hasOwnProperty.call(table, name)
    }
    if (Object.prototype.hasOwnProperty.call(table, name)) return true
    if (switchedOff.has(name)) return false
    return true
  }
  // A whole-install override, used to run the same work through the free group
  // and then the premium one. It is a test knob, so it sits above everything and
  // is named after what it is: a plan, not a role's preference.
  const plan = typeof models?.plan === 'string' ? models.plan.trim() : ''
  if (plan && offered.includes(plan)) return plan
  const perRole = models?.perRole && typeof models.perRole === 'object' ? models.perRole : {}
  const perStage = models?.perStage && typeof models.perStage === 'object' ? models.perStage : {}
  // The role's own intent sits between the install's two overrides and its
  // default: an install that never mentioned models still gets "the strong group
  // for writing, the free one for checking", because that is what the role means.
  const named = [perRole[canonical], perStage[canonical], ROLE_MODEL_GROUPS[canonical], models?.default].find(usable)
  if (named) return named.trim()
  // Everything the role asked for is outside the page's list. Take the first
  // model the page allows: a slug the gateway knows is more useful than the word
  // "premium" arriving as a model name.
  if (allowed) return [...allowed][0]
  // Nothing the role wanted survived the page's switches. The plan still has to
  // hand the transport something it can route, so it takes the first group this
  // install offers -- deterministic, visible in the same payload, and better
  // than a null that reads as "no model chosen".
  return offered.length ? offered[0] : null
}

export function modelFor(stage, config) {
  const choice = modelChoiceFor(stage, config)
  if (!choice) return null
  return resolveModel(choice, config).model
}

/** The group name behind a role's model, or null when the role pins a slug. */
export function modelGroupFor(stage, config) {
  const choice = modelChoiceFor(stage, config)
  if (!choice) return null
  return resolveModel(choice, config).group
}

// T3 validates a model slug against the catalog it last fetched, and that catalog
// lags the gateway: `group/free-group` is a live route while codex's cached list
// still names only the free models it learned earlier. A fallback inside the same
// group keeps an A/B on the side the campaign asked for, and is recorded as an
// adjustment rather than hidden.
export function fallbacksFor(stage, config) {
  const group = modelGroupFor(stage, config)
  const table = config?.session?.dispatch?.models?.groupFallbacks
  const list = group && table ? table[group] : null
  return Array.isArray(list) ? list.filter((m) => typeof m === 'string' && m) : []
}

/**
 * The plan for one dispatch, or null when the switch is off.
 *
 * Every stage is present even when the campaign configured only some of them: a
 * plan with a hole silently drops a stage, which is worse than a stage that has
 * to fall back to its own name.
 *
 * `role` is the chain node asking ('recon', 'worker'); when it is given the node
 * decides the stage and the task's declaration is only a hint (see
 * `stageForNode`). `execute` says whether this plan may be *run* on another
 * harness or is only being recorded; the dispatcher reads the same setting, and
 * it is repeated here so a plan printed in a log says what it would do.
 */
/**
 * Whether this run's arm may be executed, from the two places that answer.
 *
 * The campaign's own word is the operator's latest instruction and wins; absent
 * one, the install decides. Resolved here rather than at the call site because
 * two readers picking differently is how "recorded" and "ran" drift apart.
 */
export function executionWanted({ campaignOverride = null, install = null } = {}) {
  if (campaignOverride === 'execute' || campaignOverride === 'off') return campaignOverride === 'execute'
  return install === 'execute'
}

export function dispatchPlan({ task, config, role = null, planRoles = null } = {}) {
  if (config?.session?.dispatch?.enabled !== true) return null
  const chosen = stageForNode(role, task)
  const stage = chosen.stage
  // A change that declares its own roles narrows the plan to those; a change that
  // declares none gets the measured table for every stage, because an empty role
  // list is a silence, not a decision to hire nobody.
  const declared = Array.isArray(planRoles) ? planRoles.map((r) => canonicalStage(r)).filter(Boolean) : []
  const wanted = declared.length ? [...new Set(declared)] : STAGES
  const stages = wanted.map((name) => {
    const entry = stagesOf(config)[name] ?? {}
    const picked = harnessFor(name, config)
    const preset = typeof entry.preset === 'string' && entry.preset.trim() ? entry.preset.trim() : null
    const measured = armFor(name)
    return {
      stage: name,
      // What will run this stage. `arm` is the same value under the older name
      // the attempt record already uses, so a reader does not have to know that
      // the plan learned a second word for it.
      harness: picked.harness,
      harnessWanted: picked.wanted,
      harnessNote: picked.note,
      arm: picked.harness,
      preset,
      model: modelFor(name, config),
      modelGroup: modelGroupFor(name, config),
      modelFallbacks: fallbacksFor(name, config),
      // The third dimension: how hard this stage is asked to think. It travels
      // to the harness that takes a level, and is recorded either way.
      thinking: thinkingFor(name, config).thinking,
      thinkingWhy: thinkingFor(name, config).why,
      // The bench's answer stays visible: the plan may run a different harness
      // because the install allows only some, and then the difference between
      // "measured best" and "what ran" is the thing worth reading.
      measuredArm: measured.arm,
      why: picked.note ?? measured.why,
    }
  })
  const current = stages.find((s) => s.stage === stage) ?? stages[stages.length - 1]
  const source = declared.length ? 'the change declares its roles' : 'the measured table'
  return {
    stage,
    stageFrom: chosen.from,
    harness: current.harness,
    harnessWanted: current.harnessWanted,
    harnessNote: current.harnessNote,
    preset: current.preset,
    model: current.model,
    modelGroup: current.modelGroup,
    modelFallbacks: current.modelFallbacks,
    thinking: current.thinking,
    thinkingWhy: current.thinkingWhy,
    armTarget: current.arm,
    armWhy: current.why,
    measuredArm: current.measuredArm,
    roles: wanted,
    difficulty: difficultyOf(task, wanted.length),
    execute: config?.session?.dispatch?.armExecution === 'execute',
    why: `${task?.id ?? 'this task'} is in the ${stage} stage (${chosen.from}); ${wanted.length} role(s) planned from ${source}`,
    stages,
  }
}

/**
 * How hard this change looks, for a reader deciding whether to spend on it.
 *
 * A declaration wins; otherwise the size of the role list is the proxy, because
 * that is what the plan itself knows. It is a label on a page, not a threshold:
 * nothing in the loop branches on it yet.
 */
export function difficultyOf(task, roleCount = STAGES.length) {
  const declared = typeof task?.difficulty === 'string' ? task.difficulty.trim().toLowerCase() : ''
  if (declared === 'easy' || declared === 'medium' || declared === 'hard') return declared
  if (roleCount >= 4) return 'hard'
  if (roleCount >= 2) return 'medium'
  return 'easy'
}

/**
 * The whole routing table, for a settings page to print.
 *
 * One row per role: what would run it, what it would ask for, and what the bench
 * measured for that role. Rows are computed from config, so the page shows the
 * install's actual answer rather than a copy of the defaults.
 */
export function routingTable(config) {
  const allowed = allowedHarnesses(config)
  return {
    enabled: config?.session?.dispatch?.enabled === true,
    harnesses: allowed,
    models: groupsOf(config),
    difficultyRule: 'a declared difficulty wins; otherwise 4+ roles is hard, 2-3 medium, 1 easy',
    roles: STAGES.map((stage) => {
      const picked = harnessFor(stage, config)
      const measured = armFor(stage)
      const choice = modelChoiceFor(stage, config)
      const resolved = resolveModel(choice, config)
      return {
        role: stage,
        harness: picked.harness,
        harnessWanted: picked.wanted,
        harnessNote: picked.note,
        model: resolved.model,
        group: resolved.group,
        thinking: thinkingFor(stage, config).thinking,
        thinkingWhy: thinkingFor(stage, config).why,
        measuredArm: measured.arm,
        why: picked.note ?? measured.why,
      }
    }),
  }
}

/** The routing groups this install can use, as `{name: slug}`. */
export function groupsOf(config) {
  const raw = config?.session?.dispatch?.models?.groups
  const table = raw && typeof raw === 'object' ? raw : MODEL_GROUPS
  return Object.fromEntries(
    Object.keys(table)
      .filter((key) => typeof table[key] === 'string' && table[key].trim())
      .map((key) => [key, table[key].trim()]),
  )
}
