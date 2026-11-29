import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { svc } from '../core/services.js'
import { modelChainFor } from './models.js'
import { cliRoute, pickAdvertisedModel, readProviders, routeFor, runViaCli, runViaT3 } from './arms.js'

function textOf(output) {
  if (!Array.isArray(output)) return ''
  return output
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
}

/**
 * Model-side failures that a different model can plausibly survive: an exhausted
 * context window, a token budget, or a model that spent a slice of the attempt's
 * budget and answered nothing at all.
 *
 * A timeout used to sit on the other side of that line, because retrying it on
 * another model "only doubles the bill". That is true only while the retry has a
 * fresh budget to spend. The fallover below spends what is left of the attempt's
 * own deadline and never more, so a provider that stopped answering costs one
 * attempt's wall clock either way, and sometimes the second provider answers
 * inside it. A dead child and a crash stay where they are: those are not model
 * problems, and a second child only buys the same silence.
 */
const MODEL_LIMIT = /context[ _-]?(length|window)|too long|maximum context|max[ _-]?tokens|token (limit|budget|quota)|quota|rate limit|overloaded|capacity/i

/**
 * The least time a fallback model can be given and still be worth starting. Below
 * this the child would be cancelled before its first token in the normal case, so
 * the attempt reports its timeout instead of buying a second child that cannot
 * finish. Overridable per plugin (`session.minFalloverMs`) because the honest
 * value is a property of the provider's latency, not of the loop: 30 s is right
 * for a model that needs ~400 s of work, and far too long for a fast one.
 */
const DEFAULT_MIN_FALLOVER_MS = 30_000

/** Why an attempt ended, in the vocabulary the round records. */
export function classifyResult(res) {
  if (!res) return 'died'
  if (res.timedOut === true) return 'timeout'
  if (res.stopReason === 'completed') return 'ok'
  if (res.stopReason === 'max-tokens') return 'tokens'
  const text = String(res.error ?? '')
  if (text && MODEL_LIMIT.test(text)) return /context|compaction/i.test(text) ? 'context' : 'tokens'
  return 'died'
}

/** The models an attempt may use, in order: explicit list, then config fallbacks. */
/**
 * The model a purely textual role should run on, or null when the operator has not
 * asked for one. Only roles whose output is text qualify: planning, screening a
 * candidate, judging a report. The worker that writes the code is never downgraded
 * by this switch, because "simple" is a claim about the step, not about the round.
 */
export function modelFor(config, role) {
  const light = config?.models?.light
  if (typeof light !== 'string' || !light) return null
  const textual = role === 'planner' || role === 'judge' || role === 'screen'
  return textual ? light : null
}

export function modelChain(models, model, config, failures = 0) {
  // An entry of `null` is a real instruction: "let the host decide here". It has to
  // survive, because dropping it would promote the entry behind it into the first
  // slice -- the child would run on the fallback provider and never try the
  // session's own model at all.
  const explicit = Array.isArray(models) && models.length ? models : null
  if (explicit) {
    // A campaign that named its own chain already decided the order (and
    // `demoteChain` applied the recorded failures to it), so the config's
    // worker-by-default ordering must not be applied twice.
    const kept = explicit.map((m) => (typeof m === 'string' && m.length > 0 ? m : null))
    return kept.length ? kept : [null]
  }
  const named = typeof model === 'string' && model ? model : config?.models?.worker
  const first = typeof named === 'string' && named ? named : null
  const fallback = Array.isArray(config?.models?.fallback) ? config.models.fallback : []
  const rest = fallback.filter((m) => typeof m === 'string' && m.length > 0)
  // The ordering decision is `modelChainFor` in models.js, not an expression
  // inline here: worker first while nothing has failed, fallback first after a
  // failure with the failed worker still last, and a chain of one when no
  // fallback is configured. `failures` is the dispatcher's own count of real
  // model failures, so a retry leads with the fallback instead of re-buying the
  // ref that just died.
  const ordered = modelChainFor({ model: first, fallback: rest, failures })
  // A `null` head means "let the host decide", and it has to survive. Filtering it
  // out would make a config of `{worker: null, fallback: [...]}` dispatch its FIRST
  // child on the fallback provider -- the loop would silently run on the wrong
  // provider and would never try the session's own model at all. That is the
  // shape the default config now has. `modelChainFor` only orders named refs, so
  // the sentinel is re-attached here, in front, and never demoted.
  if (first === null) return ordered.length ? [null, ...ordered] : [null]
  return ordered.length ? ordered : [null]
}

/**
 * Split one chain entry into the two fields the host actually takes.
 *
 * The host spawns a child with `agentOptions: {provider?, model?}` — two separate
 * fields. A chain entry is either a bare model name, which leaves the provider to
 * the host, or `provider/model`. The slash form is the only way to say "this
 * fallback lives on another provider", and it exists because a fallback that
 * stays on the same provider cannot escape a provider that is breaking mid-turn —
 * which is precisely the failure that cost loom-acc2 eight rounds.
 *
 * Only the FIRST segment is a provider: model ids may contain slashes themselves
 * (command-code's are `deepseek/deepseek-v4.1-flash`), so a ref with three parts
 * keeps the rest as the model.
 */
export function parseModelRef(ref) {
  if (typeof ref !== 'string' || !ref.trim()) return { provider: null, model: null }
  const text = ref.trim()
  const at = text.indexOf('/')
  if (at <= 0) {
    const bare = at === 0 ? text.slice(1) : text
    return { provider: null, model: bare || null }
  }
  const provider = text.slice(0, at)
  const model = text.slice(at + 1)
  if (!model) return { provider: null, model: null }
  return { provider, model }
}

/**
 * What the session that asked for this campaign is actually running on.
 *
 * A child that picks its own model is a second opinion nobody asked for: the
 * loop reports one model in the attempt record and the bill names another. The
 * host keeps this answer in the optional agentDefaultModel service, and reading
 * it must never fail -- a missing service, a service that throws, or a
 * selection with no model are all "the host did not say", which leaves the spawn
 * exactly as it was before this was wired up.
 */
export async function resolveSelection(ctx) {
  try {
    const service = svc(ctx, 'agentDefaultModel')
    const raw = service?.currentSelection?.()
    const sel = raw && typeof raw.then === 'function' ? await raw : raw
    if (!sel || typeof sel !== 'object') return null
    const provider = typeof sel.provider === 'string' && sel.provider ? sel.provider : null
    const model = typeof sel.model === 'string' && sel.model ? sel.model : null
    const effort = typeof sel.reasoningEffort === 'string' && sel.reasoningEffort ? sel.reasoningEffort : null
    if (!model) return null
    return { provider, model, reasoningEffort: effort }
  } catch {
    return null
  }
}

/**
 * Owns model-backed child sessions. One attempt = one fresh child agent
 * (`spawn` provider: own session, own prompt, zero parent context).
 *
 * Strategy: `ctx.subagents.startActivation({delivery:'caller'})` hands us the
 * SubagentResult promise directly, so a round never has to poll event streams.
 *
 * A child that dies on a *model limit* (context window, token budget, quota) is
 * retried on the next model in the chain; a child that dies any other way is
 * reported as-is. The caller always learns which models were spent and why.
 */
export class Dispatcher {
  /**
   * `armRun` (T3) and `cliRun` (a plain CLI) are injected in specs so a routing
   * decision can be asserted without starting a coding agent; `cliRoute` is
   * injected for the same reason, because probing for `codex.EXE` on the test
   * machine would make the assertion depend on what is installed.
   */
  constructor({ ctx, config, log = () => {}, armRun = null, providers = null, cliRun = null, cliRouteFor = null }) {
    this.ctx = ctx
    this.config = config
    this.log = log
    // Injectable for the same reason the spawner is: a test that proves a routed
    // attempt is recorded must not depend on whether this machine's gateway is
    // solvent today.
    this.armRun = armRun ?? runViaT3
    this.cliRun = cliRun ?? runViaCli
    this.cliRouteFor = cliRouteFor ?? cliRoute
    this.providers = providers ?? readProviders
    this.parentSessionId = null
    this.owned = null
    this.cancels = new Map()
    this.disposed = false
  }

  /** Remember which session asked for the campaign, so attempts nest under it. */
  bindTo(sessionId) {
    if (sessionId) this.parentSessionId = String(sessionId)
  }

  /**
   * The agent a child activation hangs under.
   *
   * Two host services answer this question and neither is stable across
   * releases: `sessionController.resolveAgent` may hand back the agent or a
   * `{agent}` wrapper, and `agentLoop.createAgent` may hand back a handle with
   * an `.agent` field or the agent itself. Reading `.agent` off a bare agent
   * yields `undefined`, and the host then dies inside `startActivation` with
   * `Cannot read properties of undefined (reading 'id')` -- a message that
   * names neither this file nor the service, which is how eight rounds burned
   * their budget on a spawn that never started. Accept both shapes, and refuse
   * a parent that cannot identify itself.
   */
  async ensureParent() {
    if (this.owned) return this.parentAgent(this.owned, 'owned')
    const sc = svc(this.ctx, 'sessionController')
    if (this.parentSessionId && sc?.resolveAgent) {
      try {
        const resolved = await sc.resolveAgent(this.parentSessionId)
        const agent = this.agentOf(resolved)
        if (agent) return agent
      } catch (err) {
        this.log('resolveAgent failed:', err?.message ?? err)
      }
    }
    const loop = svc(this.ctx, 'agentLoop')
    if (!loop?.createAgent) throw new Error('no sessionController.resolveAgent and no agentLoop.createAgent')
    const sessionId = randomUUID()
    const handle = await loop.createAgent(this.ctx, {
      sessionId,
      meta: { cwd: this.config?.home || process.cwd() },
    })
    this.owned = handle
    return this.parentAgent(handle, 'createAgent')
  }

  /**
   * `{agent}` or a bare agent -- whichever the host returned.
   *
   * A object that carries an `agent` key whose value is not an object is a
   * wrapper with nothing inside it, not an agent: returning it would hand the
   * host `undefined` on the next hop. Everything else that is an object is
   * taken at face value, because the host is free to return a bare handle and
   * requiring `.id` here only rejects parents the host itself accepts.
   */
  agentOf(value) {
    if (!value || typeof value !== 'object') return null
    const wrapped = value.agent
    if (wrapped && typeof wrapped === 'object') return wrapped
    if ('agent' in value) return null
    return value
  }

  parentAgent(handle, source) {
    const agent = this.agentOf(handle)
    if (!agent) {
      throw new Error(`${source} returned no agent (keys: ${handle && typeof handle === 'object' ? Object.keys(handle).join(',') || 'none' : String(handle)})`)
    }
    return agent
  }

  /**
   * Run one attempt on another harness, through the host that owns it.
   *
   * Returns `null` when this attempt is not the transport's business -- no arm,
   * the loop's own arm, execution switched off, or no route -- and leaves
   * `this.armNote` saying which of those it was. A round that asked for `codex`
   * and got a DSH child must be able to record *why*, otherwise the log reads as
   * if the arm had run.
   *
   * A routed attempt's model is reported as `provider/model`, because the bare
   * slug does not say who served it and the per-model table would merge two
   * different harnesses under one name.
   */
  async delegate({ prompt, cwd, timeoutMs, label, arm = null, model = null, modelFallbacks = [], armExecution = null }) {
    if (!arm || arm === 'dsh') {
      this.armNote = null
      return null
    }
    if (armExecution !== 'execute') {
      this.armNote = { arm, routable: false, executed: false, reason: 'execution is off: the arm is recorded, not run' }
      return null
    }
    const providers = this.providers()
    const route = routeFor(arm, { providers })
    if (!route.routable) {
      this.armNote = { arm, routable: false, executed: false, reason: route.reason }
      this.log(`${label}: ${arm} not routable (${route.reason}); the loop's own child runs it`)
      return null
    }
    // Two transports, one seam, and the default is the one with fewer moving
    // parts: a plain CLI, which needs only a binary and the gateway. T3 is
    // opt-in (`armTransport: 't3'`), because it adds a settings file, a project
    // registry and a provider catalog -- three things that have each broken a
    // run -- while adding nothing a `spawn` does not already do.
    const pref = this.config?.session?.dispatch?.armTransport === 't3' ? 't3' : 'cli'
    const cli = pref === 'cli' ? this.cliRouteFor(arm, { env: process.env, home: homedir() }) : null
    const useCli = Boolean(cli?.routable)
    const transport = useCli ? 'cli' : 't3'
    const picked = pickAdvertisedModel(route.models, model, { fallbacks: modelFallbacks })
    this.log(
      transport === 'cli'
        ? `${label}: ${arm} -> CLI on ${picked.model}${picked.adjusted ? ` (${picked.reason})` : ''}`
        : `${label}: ${arm} -> T3 ${route.provider} on ${picked.model}${picked.adjusted ? ` (${picked.reason})` : ''}`,
    )
    const run = useCli
      ? await this.cliRun({ cwd, prompt, arm, model: picked.model, timeoutMs })
      : await this.armRun({ cwd, prompt, provider: route.provider, model: picked.model, timeoutMs })
    this.armNote = {
      arm,
      routable: true,
      executed: true,
      transport,
      provider: route.provider,
      model: picked.model,
      adjusted: picked.adjusted,
      reason: picked.reason,
      wallMs: run.wallMs,
    }
    const ok = run.ok === true
    return {
      sessionId: null,
      text: run.reply ?? '',
      structured: null,
      stopReason: ok ? 'completed' : run.timedOut ? 'aborted' : 'error',
      timedOut: run.timedOut === true,
      error: ok ? null : run.error ?? `the ${route.provider} run did not complete`,
      failureKind: ok ? 'ok' : run.timedOut ? 'timeout' : 'died',
      model: `${transport === 'cli' ? arm : route.provider}/${picked.model}`,
      modelsTried: [`${transport === 'cli' ? arm : route.provider}/${picked.model}`],
      modelSwitch: null,
      // The host does not meter another program's tokens for us, so billing is
      // unknown rather than zero: a zero here would claim the attempt was free.
      armRan: {
        arm,
        transport,
        provider: route.provider,
        model: picked.model,
        adjusted: picked.adjusted,
        wallMs: run.wallMs,
        threadId: run.threadId ?? null,
        status: run.status ?? null,
        billing: 'unmetered',
      },
    }
  }

  /**
   * Run one attempt, falling through the model chain on model-limit failures.
   *
   * @returns {Promise<{sessionId:string|null, text:string, structured:unknown,
   *   stopReason:string, timedOut:boolean, error:string|null,
   *   failureKind:'ok'|'timeout'|'context'|'tokens'|'died'|'exhausted',
   *   model:string|null, modelsTried:string[], modelSwitch:{from:string|null,to:string|null}|null}>}
   */
  async run(prompt, { cwd, timeoutMs = 20 * 60_000, label = 'attempt', model = null, modelFallbacks = [], models, failures = 0, onStart = null, preset = null, arm = null, armExecution = null } = {}) {
    if (this.disposed) throw new Error('dispatcher disposed')
    // A stage that named another harness may be run by the host that owns it. This
    // happens before the subagent path on purpose: a delegated arm does not need a
    // DSH child at all, and pretending it does would make the transport depend on
    // the thing it replaces.
    const delegated = await this.delegate({ prompt, cwd, timeoutMs, label, arm, model, modelFallbacks, armExecution })
    if (delegated) return delegated
    const subagents = svc(this.ctx, 'subagents')
    if (!subagents?.startActivation) throw new Error('subagents.startActivation is unavailable in this host')

    // The chain can name a model, or it can be empty and leave the choice to the
    // host. In the second case the child runs on something real, and a record that
    // says `null` files it under `unknown` -- the per-model table then cannot see
    // the default case, which is almost every campaign. Ask once, up front, what
    // the host says, and report that name for the chains that did not choose.
    const inherited = await resolveSelection(this.ctx)
    const inheritedName = inherited?.model ?? null
    // An entry of `null` means "let the host decide". It stays null for the spawn --
    // substituting a name here would make `parseModelRef` treat the inherited model
    // as an explicit choice and drop the inherited provider with it -- and is only
    // named in the record.
    // The request this attempt will spawn is built from the ordered chain: an
    // explicit campaign chain if one was passed, otherwise the config's worker +
    // fallbacks ordered by `modelChainFor` with the failures already recorded.
    const chain = modelChain(models, model, this.config, failures)
    const named = (entry) => entry ?? inheritedName ?? 'default'
    const tried = []
    let res = null
    // One attempt, one wall clock. Handing every model in the chain a fresh
    // `timeoutMs` would make an attempt cost `chain.length * timeoutMs` and overrun
    // the deadline the round wrote on its lease — after which the round discards a
    // late but real answer as a timeout anyway (see round.js). Each model therefore
    // sees only what is left of the budget it was given.
    const startedAt = Date.now()
    // The child's budget is this attempt's budget: setup inside `#one` is paid
    // out of the same clock the caller started.
    const askedAt = startedAt
    const left = () => timeoutMs - (Date.now() - startedAt)
    // Held back from the first model so a timeout can still be answered by the next
    // one. Zero by default: on this project's own rounds a healthy attempt is
    // routinely longer than half the budget (p50 ~400 s of 600 s), so carving a
    // slice out of every attempt would cut real work to buy an insurance nobody
    // asked for. A campaign that runs on a provider it does not trust can set
    // `session.fallbackReserveMs` and get the fallover for free inside the same
    // wall clock.
    const reserve = Math.max(0, Number(this.config?.session?.fallbackReserveMs) || 0)
    const minFallover = Math.max(0, Number(this.config?.session?.minFalloverMs) || DEFAULT_MIN_FALLOVER_MS)
    const diedRetryMs = Math.max(0, Number(this.config?.session?.diedRetryMs) || 0)
    // Never longer than the attempt's own budget: a reserve smaller than `minFallover`
    // cannot buy a usable slice, and stretching the first slice past `timeoutMs` would
    // break the one-attempt-one-clock rule this whole path exists to keep.
    const firstSlice =
      chain.length > 1 && reserve > 0
        ? Math.min(timeoutMs, Math.max(minFallover, timeoutMs - reserve))
        : timeoutMs
    // The retry budget is per attempt, not per dispatcher. It used to live on the
    // instance, so the first round of a campaign that hit a broken parent consumed
    // the only retry there would ever be: in loom-acc2 that turned a flaky minute
    // into eight consecutive rounds dying in 1-2 s with nothing to show. One retry
    // per run() still bounds the cost at two children.
    let infraRetried = false
    for (let i = 0; i < chain.length; i += 1) {
      const current = chain[i]
      const slice = i === 0 ? firstSlice : Math.max(1000, left())
      res = await this.#one(prompt, { cwd, timeoutMs: slice, label, model: current, onStart, askedAt, inherited, preset })
      // A child that dies silently is not a failed task, it is a broken parent:
      // after a host restart the cached agent can still be addressable while every
      // child it spawns errors immediately. Rebuild once and retry before charging
      // the round for an infrastructure bug.
      //
      // But only when there is no other model to ask. Across 22 campaigns this
      // retry fired 32 times and converted a silent death exactly never: the
      // provider was broken, not the handle, so the second child bought the same
      // silence at full price. A chain with somewhere else to go goes there
      // instead; the rebuild is the last thing an attempt has, not the first.
      //
      // The exception is a chain of one: there is nowhere else to go, so the
      // rebuild is the only remaining suspect worth paying for once.
      const noAlternative = chain.length === 1
      // How long it survived is the only liveness evidence the dispatcher has,
      // and it is enough: 1 s means the provider refused before the child did any
      // work (re-asking buys the same refusal), while minutes of silence is a
      // wedged turn that a fresh parent can plausibly restart.
      const survivedEnough = diedRetryMs <= 0 || Number(res?.elapsedMs ?? 0) >= diedRetryMs
      if (res?.infra && !infraRetried && noAlternative && survivedEnough) {
        infraRetried = true
        this.log(`child died silently (${res.error}); rebuilding the parent and retrying once`)
        await this.rebuildParent()
        res = { ...(await this.#one(prompt, { cwd, timeoutMs: Math.max(1000, left()), label, model: current, onStart, askedAt, inherited, preset })), infraRetry: true }
      }
      tried.push(named(current))
      const kind = classifyResult(res)
      const last = i === chain.length - 1
      // An infrastructure death (the model layer broke mid-turn, so the child ended
      // in error with nothing to say) is the same problem from the loop's side as an
      // exhausted one: this model could not be used. A rebuilt parent does not fix a
      // broken provider, so fall over to the next model in the chain instead of
      // charging the round for a child that never got to work. A death *with* a
      // diagnosis stays where it is: the patch was already shown to be broken, and a
      // second provider would only double the bill for the same answer.
      //
      // A timeout belongs to the same class, with one condition: the model answered
      // nothing at all inside its slice. It is tried on the next model only while the
      // attempt still has a slice worth starting — below `minFallover` a child
      // would be cancelled before its first token, which is the "doubles the bill"
      // case the old rule was protecting against.
      // A silent death is an unusable model whenever the chain can move on; the
      // single-model case is the only one where the parent rebuild above applies.
      const unusable = kind === 'context' || kind === 'tokens' || res?.infra === true || kind === 'timeout'
      const roomToFallOver = kind !== 'timeout' || left() >= minFallover
      if (kind === 'ok' || !unusable || last || !roomToFallOver) {
        // Only a budget/context exhaustion is reported as `exhausted` (one operator
        // checkpoint, see round.js). A silent provider death keeps its own kind and
        // its `infra` flag: the round is interrupted and retryable, not written off.
        const budget = kind === 'context' || kind === 'tokens'
        return {
          ...res,
          failureKind: kind === 'ok' ? 'ok' : last && budget ? 'exhausted' : kind,
          model: named(current),
          modelsTried: tried,
          modelSwitch: tried.length > 1 ? { from: tried[0], to: current } : null,
        }
      }
      this.log(
        `model ${current ?? 'default'} ${
          kind === 'timeout' ? `used its whole ${Math.round(slice)}ms slice without an answer` : `hit a limit (${kind})`
        }; trying ${chain[i + 1] ?? 'default'} with ${Math.max(0, Math.round(left()))}ms left`,
      )
    }
    return {
      ...res,
      failureKind: 'exhausted',
      model: named(chain[chain.length - 1]),
      modelsTried: tried,
      modelSwitch: tried.length > 1 ? { from: tried[0], to: chain[chain.length - 1] } : null,
    }
  }

  /** Forgetting the parent forces the next dispatch to resolve or create a live one. */
  async rebuildParent() {
    const previous = this.owned
    this.owned = null
    this.parentSessionId = null
    if (previous) {
      try {
        await previous.dispose?.()
      } catch (err) {
        this.log('parent dispose failed:', err?.message ?? err)
      }
    }
  }

  /** One child session, one model, no retry. */
  async #one(prompt, { cwd, timeoutMs, label, model, onStart, askedAt = null, inherited = undefined, preset = null }) {
    const subagents = svc(this.ctx, 'subagents')
    const startedAt = Date.now()
    const parent = await this.ensureParent()
    const controller = new AbortController()
    const agentOptions = {}
    // A child runs on the session that spawned it unless something names a model
    // explicitly -- provider, model and effort together, because half a selection
    // is how the loop ends up reporting a model it is not using.
    // The caller already asked the host once for this attempt; asking again could
    // get a different answer and would then spawn on a model the record does not
    // name. `undefined` means "nobody asked yet", so the single-model path still works.
    const selection = inherited === undefined ? await resolveSelection(this.ctx) : inherited
    const ref = parseModelRef(model)
    // Naming a model is a decision about the model only: the provider stays the
    // host's, because guessing one from a bare name is a silent redirect.
    const namesModel = Boolean(ref.model)
    if (selection) {
      if (!namesModel && selection.provider) agentOptions.provider = selection.provider
      if (!namesModel) agentOptions.model = selection.model
      if (selection.reasoningEffort) agentOptions.reasoningEffort = selection.reasoningEffort
    }
    if (ref.provider) agentOptions.provider = ref.provider
    if (ref.model) agentOptions.model = ref.model
    // `provider/model` is how a chain names a fallback that lives on another
    // provider; a bare name keeps whatever the host said above.
    const configuredEffort = this.config?.session?.reasoningEffort
    if (typeof configuredEffort === 'string' && configuredEffort) {
      agentOptions.reasoningEffort = configuredEffort
    }
    const maxTokens = Number(this.config?.session?.maxTokens) || 0
    if (maxTokens > 0) agentOptions.maxTokens = maxTokens
    // A stage plan may name the preset its stage runs under; without one the
    // campaign's configured preset applies, which is what every round did before
    // the dispatch switch existed.
    const agentPreset = preset || this.config?.session?.preset || undefined

    const request = {
      cwd,
      prompt: [{ type: 'text', text: prompt }],
      parent,
      agentOptions: Object.keys(agentOptions).length ? agentOptions : undefined,
      agentPreset,
    }
    const base = { provider: 'spawn', label, delivery: 'caller', signal: controller.signal }
    // 0.2.2-rc.3 takes the delegation request FLAT (`startActivation` destructures
    // `{provider, delivery, ...request}` and then reads `spec.parent`), so a nested
    // `request: {parent}` leaves `spec.parent` undefined. The host then dies in
    // `SubagentManager.rootOf(undefined)` with "Cannot read properties of undefined
    // (reading 'id')" -- before any child exists, which is why ten rounds looked
    // like workers refusing to start.
    //
    // The `request` key stays attached but NON-ENUMERABLE: 0.2.1's shape (and every
    // test double written against it) still reads `spec.request.prompt`, while the
    // host's rest/destructuring copies only enumerable keys and therefore never
    // forwards the alias into the provider request.
    const spec = { ...base, ...request }
    Object.defineProperty(spec, 'request', { value: request, enumerable: false })
    let activation
    try {
      activation = await subagents.startActivation(spec)
    } catch (err) {
      if (!/reading 'id'|exact live parent/i.test(String(err?.message ?? err))) throw err
      try {
        activation = await subagents.startActivation({ ...base, request })
      } catch (retryErr) {
        // The host's activation failures are opaque one-liners ("Cannot read
        // properties of undefined (reading 'id')"), which cost eight rounds before
        // anyone could tell a bad parent from a bad request. Keep the first stack
        // frames so the next occurrence names a file.
        const frames = typeof retryErr?.stack === 'string' ? retryErr.stack.split('\n').slice(1, 4).map((s) => s.trim()).join(' | ') : ''
        const head = String(retryErr?.message ?? retryErr)
        return {
          sessionId: null,
          text: '',
          structured: null,
          stopReason: 'error',
          timedOut: false,
          error: frames ? `${head} @ ${frames}` : head,
        }
      }
    }

    const childId = activation.childId
    this.cancels.set(childId, () => {
      try {
        controller.abort()
      } catch {
        /* already aborted */
      }
      try {
        subagents.interrupt?.(childId, { kind: 'ancestor', agent: parent })
      } catch (err) {
        this.log('interrupt failed:', err?.message ?? err)
      }
    })

    // Supervisors need the session id and a way to stop it.
    if (onStart) {
      try {
        onStart({
          sessionId: childId,
          abort: () => this.cancels.get(childId)?.(),
          deadline: Date.now() + Math.max(1000, Number(timeoutMs) || 1200_000),
        })
      } catch (err) {
        this.log('onStart hook failed:', err?.message ?? err)
      }
    }

    // The caller bought `timeoutMs` of the child's life, counted from when it
    // asked. Everything spent getting here - resolving the parent, starting the
    // activation, waking the provider - comes out of that budget: a clock that
    // restarts after setup hands the child a fresh ceiling on top of the old one,
    // which is how a planner with a 4-minute cap ran 8.5 minutes (48 of 161
    // planning nodes overran it in the ledger).
    const setupMs = askedAt ? Math.max(0, Date.now() - askedAt) : 0
    const remainingMs = Math.max(1000, (Number(timeoutMs) || 1200_000) - setupMs)
    let timer = null
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ __timeout: true }), remainingMs)
      if (typeof timer.unref === 'function') timer.unref()
    })

    let outcome
    try {
      outcome = await Promise.race([activation.result, timeout])
    } catch (err) {
      outcome = { stopReason: 'error', output: [], diagnostic: String(err?.message ?? err) }
    } finally {
      if (timer) clearTimeout(timer)
    }

    const timedOut = Boolean(outcome && outcome.__timeout)
    if (timedOut) {
      this.cancels.get(childId)?.()
    }
    try {
      await activation.dispose?.()
    } catch (err) {
      this.log('activation dispose failed:', err?.message ?? err)
    }
    this.cancels.delete(childId)

    if (timedOut) {
      return {
        sessionId: childId,
        text: '',
        structured: null,
        stopReason: 'aborted',
        timedOut: true,
        error: `attempt exceeded ${remainingMs}ms`,
        elapsedMs: Date.now() - startedAt,
      }
    }
    const elapsedMs = Date.now() - startedAt
    const stopReason = outcome?.stopReason ?? 'error'
    const diagnostic = outcome?.diagnostic ?? null
    // An error with nothing to say is not a verdict on the task, however long it
    // took: a turn that ended in error without a diagnostic is either a dead
    // parent (fast) or a model layer that broke mid-turn (slow - seen live as two
    // tool-call JSON objects glued together, and as a context-length 400). Say so
    // explicitly: a null diagnostic in the ledger is unreadable evidence.
    const silent = stopReason === 'error' && !diagnostic
    // The child usually *does* say why — it just says it in its own session log,
    // not on the result object. Adopting that message is the difference between
    // "parent or provider unavailable" (nothing an operator can act on) and
    // `Tool call "read": Unexpected non-whitespace character after JSON`, and it
    // is also what lets a context-length failure be classified as a model limit
    // so the fallback chain can fire.
    const recovered = silent ? this.#sessionDiagnosis(childId) : null
    const infra = silent
    return {
      sessionId: childId,
      text: textOf(outcome?.output),
      structured: outcome?.structured ?? null,
      stopReason,
      timedOut: false,
      error:
        diagnostic ??
        recovered ??
        (silent ? 'child session ended in error with no diagnostic (parent or provider unavailable)' : null),
      elapsedMs,
      infra,
      ...(recovered ? { diagnosisSource: 'session-log' } : {}),
    }
  }

  /**
   * The last error message the child recorded about itself. A child session that
   * has been told to stop, or that never started a turn, has nothing to say and
   * returns null — silence is reported as silence.
   */
  #sessionDiagnosis(childId) {
    try {
      const session = svc(this.ctx, 'sessions')?.get?.(childId)
      if (!session) return null
      const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : null
      if (!Array.isArray(events)) return null
      for (let i = events.length - 1; i >= 0; i -= 1) {
        const event = events[i]
        const type = event?.type ?? event?.kind
        if (type !== 'turn/end') continue
        const message = event?.data?.reason?.error?.message ?? event?.reason?.error?.message
        if (typeof message === 'string' && message.trim()) return message.trim()
      }
      return null
    } catch (err) {
      this.log('could not read the child session diagnosis:', err?.message ?? err)
      return null
    }
  }

  cancel(sessionId) {
    this.cancels.get(sessionId)?.()
  }

  async dispose() {
    this.disposed = true
    for (const cancel of this.cancels.values()) {
      try {
        cancel()
      } catch {
        /* best effort */
      }
    }
    this.cancels.clear()
    if (this.owned) {
      try {
        await this.owned.dispose()
      } catch (err) {
        this.log('owned agent dispose failed:', err?.message ?? err)
      }
      this.owned = null
    }
  }
}
