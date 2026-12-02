import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { runVerifier } from '../exec/verifier.js'
import { withGitOnPath } from '../exec/git-bin.js'
import {
  createWorktree,
  removeWorktree,
  diffStat,
  headCommit,
  rollbackWorkspace,
  commitWorkspace,
  changedFiles,
  trackedFiles,
  fileAtCommit,
} from '../exec/worktree.js'
import { makePatch, applyPatch } from '../exec/patch.js'
import { DEFAULT_CONFIG } from '../core/config.js'
import { toMs } from '../core/clock.js'
import { scoreAttempt, rankAttempts, decidePromotion } from '../gate/gate.js'
import { scoreOf } from '../gate/score.js'
import { commitDecision, pairedHistory, pairAgainstBase } from '../gate/sequential.js'
import { verifyMetrics } from '../gate/metrics.js'
import { buildProposalCard, renderCard } from '../chain/evidence-card.js'
import { descriptorOf } from '../chain/descriptor.js'
import { measureDeclined, measureDeclinedGate, measurePrediction } from '../chain/measure.js'
import { readDecisions, appendDecision } from '../loop/decisions.js'
import { campaignUsage, fallbackSpend, hasTokens, pricingFor, usageOfSession } from './cost.js'
import { writeLease, updateLease } from './lease.js'
import { classifyResult } from '../dispatch/session.js'
import { buildWorkerBrief, parseAttemptReport } from '../dispatch/brief.js'
import { privilegesFor, shellPrivileges } from '../dispatch/privilege.js'
import { ARM_NAMES, cliRoute } from '../dispatch/arms.js'
import { nodeExecutable, nodeOnPath, withNodeOnPath } from '../exec/node-bin.js'
import { boardPath, appendNote, readNotes, pruneNotes } from '../collab/board.js'
import { pruneLessons, selectLessons } from '../knowledge/select.js'
import { pairedImpacts, applyImpacts, shouldQuarantine, deriveLesson, shapeOf } from '../knowledge/impact.js'
import { readGlobalLessons, appendGlobalLesson } from '../knowledge/store.js'
import { induceProcedures } from '../knowledge/procedure.js'
import { fidelityCheck, halvingPlan, pickSurvivors, screenEnabled } from './halving.js'
import { adaptiveCandidateMode, secondCandidateGate } from './candidates.js'
import { planCandidates } from '../loop/candidates.js'
import { exposeIndexes } from './exposure.js'
import { runTaskLeanGate, leanSpecOf } from '../lean/task.js'
import { effectivePolicy } from '../loop/policy.js'
import { pickTask } from './selector.js'
import { findingsFrom, legBudget, questionFor, reachedFor, reflectOnQuestions, researchSketch, withDeadline } from './research-leg.js'
import { localLibrary, preferredSource } from '../research/local-index.js'
import { assignArm } from '../loop/research-trial.js'
import { runResearch } from '../research/run.js'
import { parkQuestion, recordQuestionRead, researchQuestions } from '../research/questions.js'
import { svc } from '../core/services.js'
import { oncePlateau } from './plateau.js'
import { stallTrigger } from './stall.js'
import { proposeMutations } from '../chain/mutate.js'
import { topoOrder, runnableNodes, maxParallelOf } from '../chain/spec.js'
import { nextCheckpointId } from './ids.js'
import { verifyOnce } from './verifier-reuse.js'
import { baseVerdict } from './baseline.js'
import { earnedByDifferential } from '../gate/earned.js'
import { oracleVerdict, parseOwns, oraclePathsFor, oracleNamedPaths, oracleEnforcedPaths, createdInstruments, isInstrumentPath, oracleCandidates, patchPaths } from '../gate/oracle.js'
import { parseScope, scopeVerdict } from '../gate/scope.js'
import { cardEvidence } from './review-card.js'
import { planCacheKey, cachedPlanEntry, rememberPlan, planFiles } from './recon-reuse.js'
import { guardIsPartOf, stripGuardClause } from './guard-reuse.js'
import { estimatedRoundCost, estimatedRoundTokens, overshootOf, recordedRoundTokens } from './triangle.js'
import { planBudgetMs } from './plan-budget.js'
import { dispatchPlan as planStages, executionWanted } from '../dispatch/stage-plan.js'
import { ssfPlan } from '../dispatch/ssf.js'
import { demoteChain } from './model-health.js'
import { failureDigest } from '../core/limits.js'
import { lineEndingChurn } from '../gate/churn.js'

/**
 * A verify command is written by the task, not by the harness, so it may say
 * `node` and trust PATH. The harness itself can be started from an absolute
 * path with nothing on PATH that answers `node` (the DSH runtime does exactly
 * that on Windows), and then a sound candidate fails for the wrong reason.
 * Append the interpreter's own directory: `node` resolves whenever the task
 * assumes it, and a project that provides its own earlier on PATH keeps it.
 */
// `dirname(process.execPath)` is not an answer on a host that runs the plugin
// inside an Electron app: it names the application directory, which holds no
// `node.exe`, so every task whose verifier says `node` failed for a reason that
// had nothing to do with the candidate. `withNodeOnPath` finds a directory that
// really answers the command and keeps the caller's own order behind it.
const verifierEnv = {
  // node AND git. `git` is on the developer's PATH and not on the app's, so a
  // guard running a suite that calls `git init` dies with `spawnSync git ENOENT`
  // and the round is rolled back for a directory the candidate never touched.
  PATH: withGitOnPath(withNodeOnPath(process.env.PATH)),
}

// What the brief says about the shell, so an attempt does not spend its budget
// discovering that `node` is not on PATH. Null when PATH already answers, in
// which case there is nothing worth saying.
const nodeHintPath = nodeOnPath(process.env.PATH) ? null : nodeExecutable()

/**
 * Why a candidate was stopped before it finished: a sibling already satisfied
 * the task outright (verifier passed, score 1.0), so its own result could not
 * change the round. One constant because the attempt record, the round ledger
 * and the lease must all agree on the spelling.
 */
const SOLVED_BY_SIBLING = 'solved-by-sibling'

/**
 * Did this attempt never run because the plugin was re-applied underneath it?
 *
 * Applying the bundle again disposes the dispatcher, and every `run()` still in
 * flight then answers with `dispatcher disposed`. The child never reached its
 * worktree, so the result measures a host restart, not a patch. Kept narrow on
 * purpose: a child that really died (`failureKind: 'died'`, any other error) is
 * still a failed attempt and must keep closing its round as `no-gain`.
 */
function lostToDisposal(attempt) {
  if (!attempt || attempt.screenedOut || attempt.abandoned) return false
  if (attempt.failureKind !== 'crash') return false
  return /dispatcher\s+disposed/i.test(String(attempt.error ?? ''))
}

/**
 * True when an attempt never got a chance to try: the child died of the model
 * layer, not of the patch.
 *
 * The dispatcher marks these `infra` (a silent error with no diagnostic, however
 * long it took — seen live as two tool-call JSON objects glued together and as a
 * context-length 400). A child that dies *with* a diagnosis is a real failure and
 * must keep closing its round as `no-gain`, or every broken patch could be
 * laundered as "retryable".
 */
function lostToInfrastructure(attempt) {
  if (!attempt || attempt.screenedOut || attempt.abandoned) return false
  if (attempt.infra === true) return true
  return lostToDisposal(attempt)
}

/**
 * What actually happened to one attempt, in the ledger's own vocabulary.
 *
 * The dispatcher only sees a session stop, so an aborted child looks identical
 * whether a sibling won the task or the process died. The round is the first
 * place that knows which it was, so it classifies here instead of letting the
 * default `died`/abandoned reading write a successful hand-off down as a crash.
 *
 * Order matters: a hand-off outranks every other reading, because nothing the
 * stopped child reported can change a round a sibling already solved. Then an
 * `error` stop is a death. Anything else is an ordinary outcome -- including a
 * timeout or a budget exhaustion, whose own kinds are decided earlier by
 * `classifyResult` and must not be flattened to `ok` by this function; callers
 * therefore use the `solved-by-sibling` answer only when this says so.
 *
 * `attemptId`, when supplied, keeps the rule honest: an attempt that reports
 * itself as the solver was not stopped by a sibling. Without it the presence of
 * any `solvedBy` is enough, which is what the ledger knows at that point.
 *
 * @param {{stopReason?:string|null, solvedBy?:string|null, verifierOk?:boolean,
 *          score?:number, error?:string|null, attemptId?:string|null}} input
 * @returns {{failureKind:'solved-by-sibling'|'died'|'ok'}}
 */
export function attemptOutcome(input) {
  const safe = input !== null && typeof input === 'object' ? input : {}
  const solvedBy = safe.solvedBy
  const attemptId = safe.attemptId
  const named = solvedBy !== null && solvedBy !== undefined && String(solvedBy) !== ''
  const other = attemptId === null || attemptId === undefined || String(solvedBy) !== String(attemptId)
  if (named && other) return { failureKind: SOLVED_BY_SIBLING }
  if (safe.stopReason === 'error') return { failureKind: 'died' }
  return { failureKind: 'ok' }
}

/**
 * Best score this campaign has already seen on one task, or null.
 *
 * Scores are only comparable inside a single task: a multi-task campaign runs
 * a different task each round, so an attempt on task B must not be measured
 * against a promoted attempt that was scored on task A. Without this, the
 * first task to reach 1.0 freezes the gate and every later improvement is
 * rejected for "not beating" a number that measured something else.
 */
export function bestPriorScore(rounds, taskId, beforeRound) {
  let best = null
  for (const r of rounds || []) {
    if (!r || r.taskId !== taskId || Number(r.n) >= Number(beforeRound)) continue
    // A round interrupted before its attempts ran was never measured. Its
    // absent score must not enter the gate as a zero the task has to beat.
    if (r.status === 'interrupted') continue
    // Only work that actually reached the workspace counts. An attempt can score
    // 1.0 inside its own worktree and still be thrown away (empty patch, guard
    // rollback); treating that as "task solved" would freeze the campaign on a
    // task the workspace still fails.
    if (r.landed !== true) continue
    // A summary entry may carry the attempt *count* where the ledger carries the
    // attempts; reading it as a list would throw and take the whole round down.
    for (const a of Array.isArray(r.attempts) ? r.attempts : []) {
      if (!a || a.screenedOut || a.abandoned) continue
      if (r.promotedAttemptId && a.id !== r.promotedAttemptId) continue
      const s = Number(a.score)
      if (Number.isFinite(s) && (best === null || s > best)) best = s
    }
  }
  return best
}

export function activeChain(state) {
  const found = state.chain.versions.find((v) => v.version === state.chain.activeVersion)
  if (!found) throw new Error('no active chain — call rsi_chain(action:"activate") first')
  return found.spec
}

/**
 * The chain's nodes in dependency order.
 *
 * The chain is a graph: `needs` says what must run first, and the array is only
 * a tie-breaker between independent nodes. Unnamed nodes cannot be referenced
 * by `needs`, so they keep their declaration position at the end.
 */
function orderedNodes(chain) {
  const nodes = Array.isArray(chain?.nodes) ? chain.nodes : []
  const byId = new Map()
  for (const node of nodes) {
    if (node && typeof node === 'object' && typeof node.id === 'string' && node.id.trim()) byId.set(String(node.id), node)
  }
  const out = []
  for (const id of topoOrder(chain)) {
    const node = byId.get(id)
    if (node) out.push(node)
  }
  for (const node of nodes) if (node && typeof node === 'object' && !out.includes(node)) out.push(node)
  return out
}

/**
 * The chain's own acceptance command, if it declares one.
 *
 * A chain may contain more than one verifier node (the `refactor` template has
 * a `baseline` before the map). The node that gates per-candidate work is the
 * first verifier after the map; a chain with no map, or with only a baseline,
 * still yields a usable command from its first verifier node.
 */
export function chainVerifierNode(chain) {
  const nodes = orderedNodes(chain)
  const usable = (n) => n?.type === 'verifier' && typeof n.cmd === 'string' && n.cmd.trim() !== ''
  const mapAt = nodes.findIndex((n) => n?.type === 'map')
  const afterMap = mapAt >= 0 ? nodes.slice(mapAt + 1) : []
  return afterMap.find(usable) || nodes.find(usable) || null
}

/**
 * Resolve the acceptance command for one task.
 *
 * The task's own verifier always wins: a chain may supply a gate where the task
 * states none, but it must never weaken or replace the criteria a task does
 * state. With neither there is nothing to run, and the caller fails closed
 * rather than mistaking the absence of a proof for a proof.
 */
/**
 * A command, compared the way a shell would read it.
 *
 * Two verifiers are the same test when their commands differ only in the
 * whitespace nobody types on purpose. The holdout gate uses this to tell a real
 * second opinion from a second copy of the first one; a byte comparison would
 * call `a &&  b` and `a && b` different tests and buy the same verdict twice.
 *
 * @param {unknown} cmd
 * @returns {string}
 */
export function normalizeCommand(cmd) {
  return String(cmd ?? '').replace(/\s+/g, ' ').trim()
}
export function acceptanceVerifier({ task, chain }) {
  if (task?.verify && typeof task.verify.cmd === 'string' && task.verify.cmd.trim() !== '') {
    return { spec: task.verify, source: 'task', cwd: null }
  }
  const node = chainVerifierNode(chain)
  if (!node) return { spec: null, source: 'none', cwd: null }
  const timeoutMs = Number(node.timeoutMs)
  return {
    spec: {
      cmd: node.cmd,
      ...(node.metrics && typeof node.metrics === 'object' ? { metrics: node.metrics } : {}),
      ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
    },
    source: 'chain',
    cwd: typeof node.cwd === 'string' && node.cwd.trim() ? node.cwd : null,
  }
}

/**
 * The chain's human node, if it declares one.
 *
 * `when` states when a person must look: `always` outranks autopilot, `never`
 * keeps an unattended campaign unattended, and anything else (the templates'
 * `on_gain`) keeps the established rule — autopilot applies, a normal campaign
 * waits for review.
 */
export function humanGate(chain) {
  const nodes = Array.isArray(chain?.nodes) ? chain.nodes : []
  return nodes.find((n) => n?.type === 'human') || null
}

function tailOf(text, max = 200) {
  const s = String(text || '').trim()
  if (s.length <= max) return s
  return `…${s.slice(-max)}`
}

/** A planner reports a plan in prose; the attempt-report schema would be noise. */
const RECON_GUIDE =
  'Reply with the plan as short plain text, not a JSON report: this pass is not scored and its text is handed to the implementing agents as-is. State the gap or failure, the files involved, and how success is verified.'

/**
 * The agent nodes that run before the chain's `map` node.
 *
 * These are the reconnaissance step: one fresh session inspects the task, and
 * every parallel worker gets its findings in the brief. A chain without one
 * (or one whose first node is the map) must behave exactly as it did before
 * chains had executable nodes, so an empty list here means "no extra work".
 *
 * Order comes from `needs`, not from array position: "before the map" means
 * before it in the dependency graph.
 */
export function preMapAgentNodes(chain) {
  const ordered = orderedNodes(chain)
  const mapAt = ordered.findIndex((node) => node?.type === 'map')
  // Everything from the map onward is per-candidate work; only what comes
  // before it in dependency order is shared setup.
  const setup = mapAt >= 0 ? ordered.slice(0, mapAt) : ordered
  const out = []
  for (const node of setup) {
    if (node.type !== 'agent') continue
    if (typeof node.prompt !== 'string' || !node.prompt.trim()) continue
    out.push(node)
  }
  return out
}

/**
 * The chain node a candidate implements: the map node's inner node when the
 * chain declares one, otherwise the last agent node in dependency order (a
 * chain may list its worker directly and skip the map). Dispatch labels use it
 * so a reader can tell a planner from a worker without opening the brief.
 */
function workerNodeId(chain) {
  const nodes = orderedNodes(chain)
  for (const node of nodes) {
    if (node?.type === 'map' && node.of && typeof node.of === 'object' && node.of.id) return String(node.of.id)
  }
  const agents = nodes.filter((node) => node?.type === 'agent' && node?.id)
  return agents.length ? String(agents[agents.length - 1].id) : 'work'
}

/**
 * The policy a round actually runs under: the campaign's own override, over the
 * loader config, over the built-in default.
 *
 * A campaign is the experiment, so it must be able to state its own terms
 * ("this one runs without the planner") in its own log instead of editing the
 * profile config and restarting the host — that would make every A/B
 * comparison a different build. `campaign.policy` therefore wins, but only
 * when the value is one this loop understands: a typo (`planMode: 'sometimes'`)
 * is a *rejected* override, reported by name, not silently ignored. Silently
 * accepting it would let a broken experiment pass as a successful one.
 *
 * Each value records where it came from (`campaign` / `config` / `default`) so
 * a reader can tell a deliberate override from an inherited setting.
 */
export function policyFor({ config, campaign } = {}) {
  const loop = config?.loopPolicy && typeof config.loopPolicy === 'object' ? config.loopPolicy : {}
  const raw = campaign?.policy
  // A campaign's policy is usually the promoted record (`{status, version,
  // policy:{...}}`); a bare override (`{planMode:'off'}`) is the same thing
  // without the bookkeeping, so accept both instead of demanding one shape.
  const over = raw && typeof raw === 'object' ? (raw.policy && typeof raw.policy === 'object' ? raw.policy : raw) : {}
  const rejected = []
  const sources = {}
  // Unknown values are rejected by name; the field then falls back to the
  // config (and, when the config has nothing usable either, to the default).
  const decide = (key, fromCampaign, fromConfig, valid, fallback) => {
    if (fromCampaign !== undefined && fromCampaign !== null) {
      if (valid(fromCampaign)) {
        sources[key] = 'campaign'
        return fromCampaign
      }
      rejected.push(key)
    }
    if (fromConfig !== undefined && fromConfig !== null && valid(fromConfig)) {
      sources[key] = 'config'
      return fromConfig
    }
    sources[key] = 'default'
    return fallback
  }
  const isPlanMode = (v) => v === 'off' || v === 'full' || v === 'auto'
  // Reading has one word the planner does not: `trial`. Reusing `isPlanMode`
  // here would reject it as a typo and fall back to the config, which reads as
  // "the trial ran" while every round ran under `auto`.
  const isResearchMode = (v) => v === 'off' || v === 'full' || v === 'auto' || v === 'trial'
  const isCandidateMode = (v) => v === 'cascade' || v === 'parallel'
  const isRatio = (v) => Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1
  const isPositiveInt = (v) => Number.isInteger(Number(v)) && Number(v) >= 1
  const planMode = decide('planMode', over.planMode, loop.planMode, isPlanMode, 'full')
  // Reading is bought per round the same way planning is. Config may switch it
  // off install-wide (`research.enabled`); a campaign may name its own mode.
  const researchMode = decide(
    'researchMode',
    over.researchMode,
    config?.research?.enabled === false ? 'off' : loop.researchMode,
    isResearchMode,
    'auto',
  )
  const candidateMode = decide('candidateMode', over.candidateMode, loop.candidateMode, isCandidateMode, 'parallel')
  // `minGain` is a fraction, so a negative or >1 override cannot be a policy.
  const minGain = Number(decide('minGain', over.minGain, config?.gate?.minGain, isRatio, 0.05))
  // Repetition noise is an error bar, not a policy opinion. Config-only, because
  // it describes how repeatable this host's measurements are, not what this
  // experiment wants. The shipped default is the measured pooled spread (0.1),
  // so an install that never measured its own repeatability still gets a bar
  // instead of promoting on minGain alone; an explicit zero (or junk) means
  // "not measured" and leaves the legacy comparison untouched.
  const configuredNoise = loop.noiseSpread
  const noiseSpread =
    configuredNoise === undefined || configuredNoise === null
      ? DEFAULT_CONFIG.loopPolicy.noiseSpread
      : Number.isFinite(configuredNoise) && configuredNoise > 0
        ? configuredNoise
        : null
  sources.noiseSpread = noiseSpread === null ? 'default' : 'config'
  // How many rounds in a row may die of infrastructure before the loop stops
  // itself. A provider outage is not a hard task, and burning a budget on it
  // teaches nobody anything.
  const infraPauseAfter = Number(
    decide('infraPauseAfter', over.infraPauseAfter, loop.infraPauseAfter, isPositiveInt, 3),
  )
  // Which models an attempt may use. The host reads `config.models` once at load,
  // so changing providers used to mean editing the profile and restarting the
  // app — the same constraint `campaign.policy` was built to remove for planMode.
  // A chain is all-or-nothing: applying the worker but dropping a malformed
  // fallback would look like an experiment while silently not being one.
  const isModelName = (v) => typeof v === 'string' && v.trim().length > 0
  const isModelList = (v) => Array.isArray(v) && v.every(isModelName)
  const configModels = config?.models && typeof config.models === 'object' ? config.models : {}
  const chainFrom = (source) => ({
    worker: isModelName(source?.worker) ? source.worker : null,
    fallback: isModelList(source?.fallback) ? source.fallback.slice() : [],
  })
  const configChain = chainFrom(configModels)
  const configIsSet = configChain.worker !== null || configChain.fallback.length > 0
  const fromConfig = () => {
    sources.models = configIsSet ? 'config' : 'default'
    return configChain
  }
  const overModels = over.models
  let models = fromConfig()
  if (overModels !== undefined && overModels !== null) {
    if (typeof overModels !== 'object' || Array.isArray(overModels)) {
      rejected.push('models')
    } else {
      const workerOk = overModels.worker === undefined || overModels.worker === null || isModelName(overModels.worker)
      const fallbackOk =
        overModels.fallback === undefined || overModels.fallback === null || isModelList(overModels.fallback)
      const namesSomething = isModelName(overModels.worker) || isModelList(overModels.fallback)
      if (!workerOk) rejected.push('models.worker')
      if (!fallbackOk) rejected.push('models.fallback')
      if (workerOk && fallbackOk && namesSomething) {
        models = chainFrom({ ...configModels, ...overModels })
        sources.models = 'campaign'
      }
    }
  }
  return { planMode, researchMode, candidateMode, minGain, noiseSpread, infraPauseAfter, models, sources, rejected }
}

/**
 * The model chain an attempt should be dispatched with: the campaign's own chain
 * when it named one, otherwise `undefined` so the dispatcher falls back to the
 * config exactly as before.
 */
export function modelsFor(policy) {
  const chain = policy?.models
  if (!chain) return undefined
  const fallback = Array.isArray(chain.fallback)
    ? chain.fallback.filter((name) => typeof name === 'string' && name)
    : []
  const worker = typeof chain.worker === 'string' && chain.worker ? chain.worker : null
  if (worker === null && fallback.length === 0) return undefined
  // `null` in the head position means "inherit the host's model". It must stay a
  // null rather than being dropped: a chain of nothing but fallbacks would send the
  // very first child to the fallback provider, which is the silent redirect the
  // inherited-model wiring exists to prevent.
  return worker === null ? [null, ...fallback] : [worker, ...fallback]
}

/**
 * How many of the most recent rounds were interrupted by infrastructure.
 *
 * A `dispatcher is disposed` round is a different problem - the host re-applied the
 * plugin - so it does not count: it says nothing about the provider, and pausing for
 * it would punish a normal event.
 */
export function consecutiveInfraRounds(rounds) {
  const list = Array.isArray(rounds) ? rounds : []
  let n = 0
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const r = list[i]
    if (!r || r.status !== 'interrupted' || r.reason !== 'infrastructure') break
    n += 1
  }
  return n
}

/**
 * Whether a round buys the chain's pre-map planning stage.
 *
 * `'off'` and `'full'` are decided by the policy itself; only `'auto'` reads
 * history. A timeout alone is not evidence against planning — the round may
 * have lost *because* nobody finished the plan, and blaming the plan for a loss
 * it never got the chance to prevent is exactly how a useful step gets defunded
 * for the wrong reason. The only rounds that prove planning is not
 * load-bearing are the ones that won while the planner never finished, so
 * `'auto'` requires `planTimedOut === true` **and** `promoted === true` in each
 * of the previous two rounds. One such win is a bad day; two in a row is a
 * pattern worth defunding.
 *
 * A finished plan is not evidence however the round ended, a mixed record
 * (one win, one loss) is not a pattern, and missing or short history is not
 * evidence at all: all of those keep planning on. An explicit `'off'`/`'full'`
 * always wins over the record.
 *
 * Rounds recorded before `promoted` existed carry only `status`; without the
 * field they cannot be judged on wins, so they keep the earlier timeout-only
 * rule instead of being read as losses. Every round written by `runRound` now
 * carries `promoted`, so current ledgers always take the win-aware path.
 */
export function planModeFor(rounds, policy) {
  const mode = policy?.planMode
  if (mode === 'off' || mode === 'full') return mode
  if (mode !== 'auto') return 'full'
  const history = Array.isArray(rounds) ? rounds : []
  if (history.length < 2) return 'full'
  const [prev, last] = history.slice(-2)
  // A plan was not worth its price when it ran out of time, or when it came back
  // having named nothing. The second case is the expensive one: the ledger says 85
  // of 132 planned rounds got no text back while still spending ~24% of the wall
  // clock, and `planUsable` was written for every one of them and read by nobody.
  // It is three-state -- only an explicit false means "named nothing"; a record
  // written before the field existed cannot answer, and reading absence as failure
  // would defund planning on every old ledger.
  const wasted = (r) => r?.planTimedOut === true || r?.planUsable === false
  const won = (r) => r?.promoted === true
  // A round that ran with planning switched off recorded no plan at all, so it
  // looks neither wasted nor planned. Reading it as neutral makes the round that
  // proves the loop works without a plan the one that flips the decision back:
  // the campaign then buys a planner every other round for as long as it runs.
  // Once planning is off it stays off while the unplanned rounds keep landing, and
  // one unplanned round that fails is enough to buy a plan again -- planning comes
  // back when there is something to plan for.
  const skipped = (r) => r?.planMode === 'off'
  if (skipped(last)) return won(last) ? 'off' : 'full'
  if (skipped(prev) && skipped(last)) return won(prev) && won(last) ? 'off' : 'full'
  // A ledger that predates `promoted` cannot say whether a wasted round won;
  // fall back to the win-blind rule those records were judged by, rather than
  // treating "unrecorded" as "lost".
  if ([prev, last].some((r) => typeof r?.promoted !== 'boolean')) {
    return wasted(prev) && wasted(last) ? 'off' : 'full'
  }
  return wasted(prev) && won(prev) && wasted(last) && won(last) ? 'off' : 'full'
}

/**
 * Whether this round pays for reading before it writes.
 *
 * Same question as `planModeFor` one level out: planning asks "what should this
 * round do", reading asks "what do we already know about the thing it keeps
 * failing at". The loop has never asked either question — measured 2026-11-26,
 * `grep -rn "research" src/runtime/*.js` is comments only — so every gap it has
 * found cost a round to find. A read is cheaper than a wasted round, and a read
 * on a campaign that is already landing is money for nothing.
 *
 * Three states, and the uncertain ones resolve to reading rather than to
 * silence: a missing `promoted` means the record cannot answer, and reading an
 * absence as a loss would leave the knob disarmed on every campaign that ran
 * before this commit.
 */
export function researchModeFor(rounds, policy) {
  const mode = policy?.researchMode
  if (mode === 'off' || mode === 'full') return mode
  // A trial's arm is not a decision about this round's history: it is a coin
  // tossed before the round runs, so the two arms do not depend on the outcome.
  // `trial` therefore leaves this function as 'trial' and the arm is resolved at
  // the call site, which is the only place that knows the campaign and the number.
  if (mode === 'trial') return 'trial'
  // A value that is not one of the three words is a typo, and a typo must not
  // quietly disarm the leg. Same reading as `planModeFor`.
  if (mode !== 'auto') return 'full'
  const history = Array.isArray(rounds) ? rounds : []
  if (!history.length) return 'full'
  const last = history[history.length - 1]
  const prev = history.length > 1 ? history[history.length - 2] : null
  const answered = (r) => typeof r?.promoted === 'boolean'
  const readIt = (r) => Boolean(r?.research) && r.research.mode !== 'off'
  if (!answered(last)) return 'full'
  // A round a person stopped was never judged, so it is not evidence against
  // reading. Same reason `plateauReached` skips it.
  if (last.status === 'interrupted') return 'full'
  // Losing is the condition reading exists for.
  if (last.promoted !== true) return 'full'
  // Won without reading: the loop is moving, and reading now would be a cost
  // with no question behind it.
  if (!readIt(last)) return 'off'
  // Read and did not use it: the read was affordable and useless, which is the
  // one combination that should defund itself immediately.
  if (last.research.used === false) return 'off'
  // One win while reading is not enough: the read may be what caused it. Two in
  // a row says the campaign can hold its ground, and the next round can try
  // without.
  if (prev && answered(prev) && prev.promoted === true && prev.status !== 'interrupted' && readIt(prev)) return 'off'
  return 'full'
}

/**
 * The deadline this round's planner may take: the configured ceiling, reduced by
 * whatever the campaign's own record says the planner has been buying (see
 * `plan-budget.js`). Kept as one function so the planner dispatch and the record
 * it writes cannot disagree about the number.
 */
function plannerBudget(state, config) {
  const ceiling = Number(config?.session?.planTimeoutMs)
  return planBudgetMs(state?.rounds, Number.isFinite(ceiling) ? { ceiling } : {})
}

/**
 * Run the pre-map agent nodes, one fresh session each, and return their text.
 *
 * A node is a planning step, not an attempt: it never produces a patch, never
 * touches the campaign workspace (it gets a throwaway worktree of the base
 * commit) and can never fail the round. Every outcome — including a throw, a
 * timeout, an empty or error reply — is recorded as `node.finished` and the
 * round continues with whatever findings were usable.
 *
 * A plan is not evidence: no attempt, promotion or score depends on it, so a
 * plan whose inputs (chain version, task, node prompt, prior findings) are
 * unchanged is reused instead of re-derived. The base commit is *not* an input:
 * a plan describes the files it names, and a commit that touches none of them
 * moves the base without moving the subject. Such a reuse is recorded with
 * `reused: true`, `planBasis: 'delta'` and `durationMs: 0`; an identical base is
 * `planBasis: 'same'`. Any overlap with a named file, an empty file list, or a
 * delta that cannot be computed falls back to a real planning call, because a
 * stale plan is worse than an expensive one.
 */
async function runPreMapNodes({ runtime, view, state, config, dispatcher, task, chain, round, planTimeoutMs, models, log }) {
  const findings = []
  // A timed-out planner is not a plan. The round still runs, but it records
  // that it did so without reconnaissance instead of pretending the empty
  // findings were a considered answer.
  let planTimedOut = false
  // Planning is the one call every round makes before anything can succeed, so
  // it may run on its own model: `models.meta` names a model for the planning
  // role and outranks everything else. Otherwise the planner dispatches on the
  // same chain the workers use this round -- the demoted one included. A chain
  // that demotes a dying ref for the workers but keeps buying plans from it is
  // demoting the cheap call and paying for the expensive one. Candidates below
  // never consult `meta`.
  const metaModel = typeof config.models.meta === 'string' && config.models.meta ? config.models.meta : null
  const planModel = metaModel || config.models.worker || null
  // When the round has no explicit chain, `undefined` keeps the dispatcher's own
  // resolution (config worker + fallback) exactly as before.
  const planModels = metaModel ? undefined : Array.isArray(models) ? models : undefined
  // The deadline is decided once per round by the caller (`plannerBudget`), so
  // every planning node in this round runs under the same window and the record
  // it writes cannot disagree with the dispatch it made.
  const nodes = preMapAgentNodes(chain)
  // One tree, one base commit: every node in this round is planned against the
  // same worktree branch point, so read it once for all of them.
  const base = nodes.length ? await headCommit(state.workspace).catch(() => null) : null
  // A planning node is ready when every node it `needs` is settled. Ids outside
  // this stage -- the map, its verifier, the human gate -- count as settled
  // here: they are not this loop's work, and validation already refused a graph
  // that named a node it does not declare.
  const byId = new Map(nodes.map((node) => [String(node.id), node]))
  const stageIds = new Set(byId.keys())
  const graphIds = (Array.isArray(chain?.nodes) ? chain.nodes : [])
    .map((n) => (n && typeof n === 'object' && typeof n.id === 'string' && n.id.trim() ? n.id : null))
    .filter(Boolean)
  const settled = new Set(graphIds.filter((id) => !stageIds.has(id)))
  const pending = new Set(stageIds)
  const width = maxParallelOf(chain)
  while (pending.size) {
    // Ask the chain what may run instead of walking topoOrder: two branches that
    // share nothing are both ready at once, and one that needs the other waits
    // for the node it named rather than for whatever the array happened to put
    // first. This stage still writes one node's events per pass, so `width` only
    // bounds how many ready ids a pass may consider; a wider pool is the graph's
    // to declare, and replay stays deterministic either way.
    const ready = runnableNodes(chain, [...settled]).filter((id) => pending.has(id))
    const id = (ready.length ? ready : [...pending]).slice(0, width)[0]
    pending.delete(id)
    settled.add(id)
    const node = byId.get(id)
    const startedAt = Date.now()
    const record = {
      id,
      type: 'agent',
      role: node.role ?? null,
      round,
      attempt: 1,
      ok: false,
      reused: false,
      planBasis: null,
      base,
      durationMs: 0,
      sessionId: null,
      stopReason: null,
      // The model this node actually planned with. Null until a dispatch
      // happens: a reused plan was not planned by anyone in this round.
      model: null,
      timedOut: false,
      error: null,
      summary: '',
    }
    const key = planCacheKey({ base, chain, task, node, objective: state.objective, prior: findings })
    const entry = key ? cachedPlanEntry(view.dir, key) : null
    // A plan stays valid while the files it names have not moved. The same base
    // is the same tree by construction; otherwise measure the delta from the
    // tree the plan saw and reuse only on a known, thoroughly disjoint answer.
    // No diff, no named files, or any overlap: plan for real.
    let planBasis = null
    if (entry) {
      if (entry.base === base) planBasis = 'same'
      else {
        const changed = await changedFiles(state.workspace, entry.base, base).catch(() => null)
        const named = entry.files
        if (changed !== null && named.length > 0 && !named.some((file) => changed.includes(file))) {
          planBasis = 'delta'
        }
      }
    }
    if (planBasis) {
      record.ok = true
      record.reused = true
      record.planBasis = planBasis
      record.stopReason = 'reused'
      record.durationMs = 0
      record.summary = tailOf(entry.plan, 400)
      // The plan is the point of the node: workers must still receive it.
      findings.push({ id, role: node.role ?? null, text: entry.plan })
      runtime.append(view, 'node.finished', record, 'system')
      log(`round ${round}: chain node ${id} reused the plan (${planBasis}) for ${String(base).slice(0, 12)}`)
      continue
    }
    const wtPath = join(runtime.home, 'worktrees', state.id, `recon-${id}`)
    const branch = `loom/${state.id}/recon-${id}`
    let planText = ''
    try {
      // Name the node before the work starts. Without this a node that takes the
      // host down leaves nothing but a missing finish; with it the folded state
      // can mark the instance lost and say which one it was.
      runtime.append(
        view,
        'node.started',
        { id, type: 'agent', role: node.role ?? null, round, attempt: 1, at: startedAt, base, deadlineMs: planTimeoutMs },
        'system',
      )
      // Inspect the base commit in isolation: an agent that ignores "do not
      // edit" must not dirty the workspace the next promotion lands in.
      await createWorktree({ repo: state.workspace, dir: wtPath, branch })
      const brief = buildWorkerBrief({
        objective: state.objective,
        task: { id: `${task.id}:${id}`, prompt: node.prompt },
        chain: { name: chain.name, version: chain.version },
        constraints: [
          `You are the "${node.role || id}" node of this chain, running before the implementation attempts.`,
          `Work ONLY inside ${wtPath}. Do not read or write outside it.`,
          'This is a reconnaissance pass: inspect the repository and report. Do not change any file.',
        ],
        plan: findings,
        reportGuide: RECON_GUIDE,
        // The node is stopped by a clock; telling it nothing about that clock
        // is how 85 of 132 planners spent the whole window and returned
        // nothing at all.
        budgetMs: planTimeoutMs,
        workspace: { branch, cwd: wtPath },
      })
      const res = await dispatcher.run(brief, {
        cwd: wtPath,
        timeoutMs: planTimeoutMs,
        // The node id alone does not say what kind of dispatch this was; the
        // "plan" marker does, and it is what a label is for.
        label: `loom:${state.id}:r${round}:plan:${id}`,
        model: planModel,
        ...(planModels ? { models: planModels } : {}),
      })
      const text = String(res?.text ?? '').trim()
      planText = text
      record.sessionId = res?.sessionId ?? null
      record.stopReason = res?.stopReason ?? null
      // Record the model that actually planned. A dispatcher that reports the
      // model it used is authoritative; otherwise the one we asked for is the
      // only honest answer.
      record.model = res?.model ?? planModel
      // The dispatcher reports a real timeout as `timedOut: true` (with
      // stopReason 'aborted'); a fake or a future dispatcher may say
      // 'timedOut' directly. Either spelling means the same thing here.
      record.timedOut = res?.timedOut === true || res?.stopReason === 'timedOut'
      record.error = res?.error ?? null
      record.ok = !record.timedOut && res?.stopReason !== 'error' && !res?.error && text.length > 0
      if (record.timedOut) planTimedOut = true
      record.summary = tailOf(text, 400)
      if (record.ok) findings.push({ id, role: node.role ?? null, text })
      else {
        log(
          `round ${round}: chain node ${id} produced no usable plan (${record.stopReason || record.error || 'empty reply'}); continuing without it`,
        )
      }
    } catch (err) {
      record.error = String(err?.message ?? err)
      log(`round ${round}: chain node ${id} failed:`, record.error)
    }
    record.durationMs = Date.now() - startedAt
    // Only a usable plan is worth remembering: caching a failure would make the
    // next round reuse the failure instead of trying again. The tree it saw is
    // part of the entry so a later round can tell whether it still applies.
    if (record.ok && planText) {
      const files = planFiles(planText, await trackedFiles(state.workspace))
      rememberPlan(view.dir, key, planText, { base, files })
    }
    runtime.append(view, 'node.finished', record, 'system')
    await removeWorktree({ repo: state.workspace, dir: wtPath }).catch(() => {})
  }
  return { findings, planTimedOut }
}

/**
 * What the next round is told about the last one.
 *
 * Exported so a spec can hold the whole channel — a failed attempt's log,
 * the digest that keeps the lines naming the breakage, and the brief that
 * carries it — without spending a round to see it.
 */
export function lastFailure(state) {
  const prev = state.rounds[state.rounds.length - 1]
  if (!prev) return null
  // A summary entry may carry the attempt count rather than the attempts, so
  // read it only when it is the list it claims to be.
  const failed = (Array.isArray(prev.attempts) ? prev.attempts : []).filter((a) => !a.verifierOk)
  if (!failed.length) return null
  const worst = failed[failed.length - 1]
  const detail = worst.reportError || worst.error || worst.stdoutTail || worst.agentTail || ''
  return {
    reason: worst.abandoned ? `attempt was written off (${worst.reason ?? worst.abandoned})` : 'verifier failed in the previous round',
    // A tail of 300 chars is enough for "REWARD=0", not for the twelve
    // node ids a grader prints under it. The digest keeps the lines that
    // name the breakage, which is the part the next worker can act on.
    detail: failureDigest(detail) || tailOf(detail, 300),
  }
}

/**
 * What an attempt records when it was stopped before it could be judged. The
 * verifier never ran, so the ledger gets a failing verdict that says so rather
 * than a pass or a silence that would read as evidence.
 */
export function abandonedVerdict(reason, cwd) {
  // `skipped` and `measured` are the part that matters. A stopped attempt keeps
  // the patch it made, and 29 of them in this ledger held one -- but a verdict
  // that only says `ok: false` reads downstream as "this work failed", so the
  // triangle counts an unmeasured diff as a bad one. It was never looked at.
  const why = typeof reason === 'string' && reason ? reason : 'unknown'
  return {
    ok: false,
    exitCode: null,
    signal: null,
    timedOut: false,
    durationMs: 0,
    stdout: '',
    stderr: `not verified: attempt was abandoned (${why})`,
    metrics: {},
    command: null,
    cwd,
    skipped: true,
    measured: false,
    reason: why,
  }
}

/**
 * Everything the worker needs, and nothing it does not: no transcript, no
 * sibling history beyond a handful of notes, no knowledge the round has not
 * earned yet.
 */
function attemptBrief({ chain, state, task, verifyCmd, verifyHidden = false, worktree, attemptId, index, total, notes, lessons, plan = [], research = [], maxChars, budgetMs }) {
  const mapNode = (chain.nodes || []).find((n) => n.type === 'map')
  const rolePrompt =
    mapNode?.of?.prompt ||
    (verifyHidden
      ? 'Do the task in your worktree. The verifier is hidden, so you cannot check your own work against it.'
      : 'Do the task in your worktree, then run the verification command.')
  const constraints = state.constraints.filter((c) => c.active).map((c) => c.text)
  constraints.push(
    rolePrompt,
    `Work ONLY inside ${worktree}. Do not read or write outside it.`,
    ...(verifyHidden
      ? ['The verifier for this task is hidden: you cannot run it, and you will not see its output. Do the task from its prompt alone.']
      : [`The verifier will run: \`${verifyCmd}\` in that directory. Make it pass.`]),
    'Do not edit the verifier command or tests to make them pass; fix the actual problem.',
    'If the task is impossible, say so explicitly and explain why; a clean failure is useful.',
  )
  return buildWorkerBrief({
    objective: state.objective,
    task: { id: task.id, prompt: task.prompt, ...(verifyHidden ? { verify: { hidden: true } } : { verify: task.verify }) },
    chain: { name: chain.name, version: chain.version },
    attemptIndex: index,
    totalAttempts: total,
    constraints,
    notes,
    lessons,
    plan,
    research,
    previousFailure: lastFailure(state),
    workspace: { branch: `loom/${state.id}/${attemptId}`, cwd: worktree },
    ...(maxChars ? { maxChars } : {}),
    ...(budgetMs ? { budgetMs } : {}),
  })
}

/**
 * Screening pass: cheap check, short deadline, no promotion. Its only job is to
 * tell us which candidates deserve the expensive attempt. Whatever the worker
 * learned in the screen stays in its worktree, so a survivor starts ahead.
 */
async function screenCandidate({ runtime, view, state, config, dispatcher, task, attemptId, workerId = 'work', models, log }) {
  const startedAt = Date.now()
  const wtPath = join(runtime.home, 'worktrees', state.id, attemptId)
  const branch = `loom/${state.id}/${attemptId}`
  const out = { ok: false, exitCode: null, durationMs: 0, sessionId: null, stopReason: null, error: null }
  try {
    await createWorktree({ repo: state.workspace, dir: wtPath, branch })
    const prompt =
      task.screen.prompt ||
      'Screening pass, cheap on purpose: read the code and the failing check, identify the likely cause, and write a short plan. Do not rewrite the codebase yet.'
    const brief = buildWorkerBrief({
      objective: state.objective,
      task: { id: `${task.id}:screen`, prompt, verify: task.screen.cmd },
      chain: { name: 'screen', version: 0 },
      constraints: [
        `Work ONLY inside ${wtPath}. Do not read or write outside it.`,
        `The screening check runs: \`${task.screen.cmd}\``,
        'This is a screening step — cheap and fast — and it is not promoted on its own.',
        'Spend at most 60 seconds and at most 3 tool calls. Then stop.',
        'End with exactly one line: `VERDICT: likely` or `VERDICT: maybe` or `VERDICT: unlikely`, followed by one sentence naming the cause.',
      ],
      workspace: { branch, cwd: wtPath },
    })
    const timeoutMs = Math.max(30_000, Math.min(config.halving?.screenTimeoutMs ?? 180_000, config.session.attemptTimeoutMs))
    // The screen is a child session too, so the same rule applies: a task that
    // did not ask for a shell does not get one for its cheap pass either.
    // Otherwise `workerShell: 'declared'` would be a rule about the expensive
    // attempt only, and a screening pass could still run commands.
    const screenPrivileges = privilegesFor(task, config)
    let screenDenied = null
    const run = await dispatcher.run(brief, {
      cwd: wtPath,
      timeoutMs,
      label: `loom:${workerId}:${attemptId}:screen`,
      // A screen is a classification, not a solve: let the campaign name a
      // cheaper model for it. Falling back to the worker keeps old campaigns
      // byte-identical.
      model: config.halving?.screenModel || config.models.worker || null,
      models,
      ...(screenPrivileges.shell
        ? {}
        : {
            onStart: ({ sessionId }) => {
              screenDenied = shellPrivileges.deny(sessionId, screenPrivileges.reason)
            },
          }),
    })
    if (screenDenied) shellPrivileges.release(screenDenied)
    const ver = await runVerifier(task.screen, { cwd: wtPath, timeoutMs: config.verify.timeoutMs, env: verifierEnv })
    // A screen is a model call too. Billing it only when a full attempt runs
    // makes halving look cheaper than it is: the saving has to be measured net
    // of the passes that bought it, or a policy that screens everything reads
    // as free. Same pricing path as a full attempt, so a relay's table applies.
    const screenPricing = pricingFor(config.models?.pricing, run.model)
    const screenSpend = usageOfSession(runtime.ctx, run.sessionId, screenPricing.table)
    const screenBilled = hasTokens(screenSpend.usage) ? screenSpend : fallbackSpend(brief, run.text, screenPricing.table)
    // The verdict is the only part of a screen the round can act on; a screen
    // that answers in prose still gets a rank, just a neutral one.
    const verdictMatch = String(run.text ?? '').match(/VERDICT:\s*(likely|maybe|unlikely)/i)
    const verdict = verdictMatch ? verdictMatch[1].toLowerCase() : null
    const rank = verdict === 'likely' ? 2 : verdict === 'unlikely' ? 0 : 1
    Object.assign(out, {
      ok: Boolean(ver.ok),
      exitCode: ver.exitCode ?? null,
      verdict,
      rank,
      privileges: screenPrivileges,
      costUsd: screenBilled.usd ?? 0,
      tokens: tokensOf(screenSpend, brief, run.text),
      sessionId: run.sessionId ?? null,
      stopReason: run.stopReason ?? null,
      error: run.error ?? null,
    })
  } catch (err) {
    out.error = String(err?.message ?? err)
    log(`round screening for ${attemptId} failed:`, out.error)
  }
  out.durationMs = Date.now() - startedAt
  return out
}

/**
 * How many candidates may be in flight at once.
 *
 * `session.maxConcurrent` already caps how many rounds the campaign ticker
 * runs, so it must mean the same thing inside a round: the number of attempts
 * in flight. A missing or nonsensical value means "no cap": defaulting it to 1
 * would silently restore the serial walk, and treating 0 as a hard limit would
 * stall dispatch forever.
 */
function dispatchLimit(config, total) {
  const cap = Number(config?.session?.maxConcurrent)
  if (!Number.isFinite(cap) || cap < 1) return Math.max(1, total)
  return Math.max(1, Math.min(Math.floor(cap), Math.max(1, total)))
}

/**
 * Tokens for one attempt: the meter/log figure when the session actually
 * reported usage, otherwise a character-count estimate. The estimate is the
 * point — without it the cost leg of the triangle reads zero on every real
 * ledger, because child sessions publish no `usage` block.
 */
export function tokensOf(spend, brief, text) {
  const u = spend?.usage
  const measured = (Number(u?.inputTokens) || 0) + (Number(u?.outputTokens) || 0)
  if (measured > 0) return measured
  return Math.ceil(((brief?.length || 0) + (text?.length || 0)) / 4)
}

/**
 * The round's triangle, measured rather than inferred: wall time, how much of it
 * the candidates used, how much the verifiers used, and what the models cost.
 * `attemptMs` above `durationMs` means the round ran in parallel; `verifierMs`
 * that rivals it means the gate, not the agent, is the bottleneck.
 *
 * `planMs` is the wall time spent in the nodes that run before the candidates.
 * It is passed in because only the caller sees those nodes: without it, planning
 * hides inside `durationMs` and a reader cannot tell a slow agent from a slow
 * reconnaissance step. Defaulting to 0 keeps a round with no planned nodes a
 * measurement ("this round planned nothing") rather than an unknown.
 *
 * `holdoutMs`/`holdoutRuns` are the same split for the gate that runs after the
 * candidates: `durationMs` contains that proof, so without them a round reads as
 * pure candidate work and the loop looks slower than it was.
 */
export function roundStats(attempts, startedAt, verifierRuns, verifierMs, planMs = 0, priceSource = null, holdoutMs = 0, holdoutRuns = 0) {
  let attemptMs = 0
  let tokens = 0
  let costUsd = 0
  for (const a of Array.isArray(attempts) ? attempts : []) {
    attemptMs += Number(a?.durationMs) || 0
    tokens += Number(a?.tokens) || 0
    costUsd += Number(a?.costUsd) || 0
  }
  return {
    durationMs: Math.max(0, Date.now() - startedAt),
    planMs: Math.max(0, Number(planMs) || 0),
    attemptCount: Array.isArray(attempts) ? attempts.length : 0,
    attemptMs,
    verifierRuns,
    verifierMs,
    holdoutMs: Math.max(0, Number(holdoutMs) || 0),
    holdoutRuns: Math.max(0, Number(holdoutRuns) || 0),
    tokens,
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    // Which table priced the tokens above: 'default' means the documented
    // fallback rates, 'configured' means the campaign supplied its own.
    priceSource,
  }
}

/**
 * How often this campaign has solved one task, or `null` when it has never
 * measured a round on it.
 *
 * Only earlier finished rounds on the same task count, and only ones that
 * produced a verdict: a budget or interrupted round never measured the task, so
 * counting it as a failure would price the hedge on an attempt that never
 * happened. A round counts as solved when its patch landed or it was promoted,
 * matching the gate's own notion of a solved task.
 */
function taskSolveRate(rounds, taskId, beforeRound) {
  let measured = 0
  let solved = 0
  for (const round of Array.isArray(rounds) ? rounds : []) {
    if (!round || round.taskId !== taskId) continue
    if (Number(round.n) >= Number(beforeRound)) continue
    if (round.status === 'interrupted' || round.status === 'budget') continue
    measured += 1
    if (round.landed === true || round.promoted === true || round.status === 'promoted') solved += 1
  }
  return measured ? solved / measured : null
}

/**
 * Wall-clock budget left in the campaign, or `null` when the ledger cannot say.
 *
 * `budget.minutes` is a campaign cap measured from `createdAt`; a state that
 * carries neither (a fixture, or a ledger from before the wall-clock cap) has no
 * answer, and `null` is how the caller knows not to price a tail against a clock
 * that does not exist.
 */
function budgetLeftMsOf(state) {
  const minutes = Number(state?.budget?.minutes)
  // `createdAt` is `ev.t`, a number of milliseconds. `Date.parse` of that is
  // always NaN, so this function used to return null forever -- and the caller
  // reads null as "the ledger cannot say", a legitimate answer, so the priced
  // hedge was never asked in 464 rounds of record.
  const startedAt = toMs(state?.createdAt)
  if (!Number.isFinite(minutes) || startedAt === null) return null
  return Math.max(0, minutes * 60_000 - (Date.now() - startedAt))
}

/**
 * What one more candidate is expected to add at the tail, in ms.
 *
 * Prefer this campaign's own measured attempts; a campaign with no timing falls
 * back to the per-attempt wall-clock cap, which is the most the loop can be
 * asked to wait for one candidate anyway. The mean is deliberate: the tail is a
 * cost, not a worst case.
 */
function candidateTailMs(rounds, config) {
  const durations = []
  for (const round of Array.isArray(rounds) ? rounds : []) {
    for (const attempt of Array.isArray(round?.attempts) ? round.attempts : []) {
      const ms = Number(attempt?.durationMs)
      if (Number.isFinite(ms) && ms > 0) durations.push(ms)
    }
  }
  if (durations.length) return durations.reduce((sum, ms) => sum + ms, 0) / durations.length
  const cap = Number(config?.session?.attemptTimeoutMs)
  return Number.isFinite(cap) && cap > 0 ? cap : 600_000
}

/**
 * What one candidate has been costing this campaign, in dollars.
 *
 * Mean of the attempt costs the ledger recorded. A campaign whose attempts carry
 * no cost reads 0, which only means "the record cannot price the dollars" — the
 * tail check still applies. A negative cost is not a discount.
 */
function candidateCostUsd(rounds) {
  const costs = []
  for (const round of Array.isArray(rounds) ? rounds : []) {
    for (const attempt of Array.isArray(round?.attempts) ? round.attempts : []) {
      const usd = Number(attempt?.costUsd)
      if (Number.isFinite(usd) && usd >= 0) costs.push(usd)
    }
  }
  return costs.length ? costs.reduce((sum, usd) => sum + usd, 0) / costs.length : 0
}

/**
 * One round: pick a task, run `candidates` attempts in isolated worktrees, verify
 * mechanically, promote the best one. Never throws: every failure becomes an
 * event + (when it needs a human) a checkpoint.
 */
export async function runRound({ runtime, view, config, dispatcher, log, notify = null }) {
  const state = view.state
  // The round number is ledger identity, and the holdout rotation is a function
  // of it: derive the next one from the highest number already projected, not
  // from the array length. An embedder that re-projects a round (or folds one
  // twice) would otherwise make the length overcount and skip a number, which
  // would silently re-point every later holdout pick.
  const n = state.rounds.reduce((max, r) => Math.max(max, Number(r?.n) || 0), 0) + 1
  // L2: the promoted loop policy overrides the plugin defaults for this campaign.
  const policy = effectivePolicy({ state, config })
  const chain = activeChain(state)
  // The campaign's own override wins for the decisions it names: a campaign
  // that says "no planner" in its log must not depend on the loader config.
  const campaignPolicy = policyFor({ config, campaign: state })
  if (campaignPolicy.rejected.length) {
    log(`campaign policy rejected unknown value(s) for ${campaignPolicy.rejected.join(', ')}; the config applies instead`)
  }
  // Per campaign, per policy: whether this round pays for planning at all.
  const planMode = planModeFor(state.rounds, campaignPolicy)
  // Whether this round buys a read before it writes. Decided once, beside the
  // planner, because both answer the same question one level apart and a round
  // that recorded a different number from the one it used cannot be audited.
  const researchChoice = researchModeFor(state.rounds, campaignPolicy)
  // A trial is the one mode whose arm is not a function of the round's history.
  // It is still deterministic in (campaign, round), so the ledger can be replayed
  // and the same arm comes back -- which is what makes the comparison auditable.
  const trialArm = researchChoice === 'trial' ? assignArm({ campaign: state.id, round: n }) : null
  const researchMode = trialArm ?? researchChoice
  // Which models the workers in this round may use — the campaign's chain when it
  // named one, otherwise the config's. Without an override `modelsFor` returns the
  // config chain itself, which is what the dispatcher would have resolved anyway.
  // A chain that keeps handing the first slice to a ref that keeps dying is a
  // queue with an optimist at the front. The ledger already says which refs have
  // not delivered; this is the one place that reads it before dispatching. The
  // rule is off unless a campaign asks for it (`models.demoteAfter`), because
  // reordering a working chain is a change nobody requested.
  const configuredModels = modelsFor(campaignPolicy)
  const demoteAfter = Number(config?.models?.demoteAfter ?? 0)
  const demotion = demoteAfter > 0
    ? demoteChain(configuredModels ?? [], state.rounds, { after: demoteAfter })
    : { chain: configuredModels ?? [], demoted: [] }
  const models = configuredModels === undefined ? undefined : demotion.chain
  if (demotion.demoted.length) {
    log(`models demoted to the back of the chain: ${demotion.demoted.join(", ")}`)
  }
  // Planning is bounded work and gets its own, shorter deadline; attempts keep
  // the per-attempt cap. The ceiling comes from config, but the deadline the
  // planner actually gets is learned from what its last few runs bought: a
  // planner that keeps hitting the ceiling gets half of it next time, and one
  // finished plan earns the whole budget back. Decided here, once per round, so
  // the dispatch and the record it writes cannot disagree.
  const planTimeoutMs = plannerBudget(state, config)
  const workerId = workerNodeId(chain)
  // Resolve the round-level table once for the records that describe the round
  // (a split table answers `default` when no model is named). Each attempt is
  // priced again below with the model that actually answered, because one
  // campaign can run the same model through relays with different rates.
  const pricing = pricingFor(config.models?.pricing)
  const raise = (kind, payload) => {
    const id = raiseCheckpoint(runtime, view, kind, payload)
    if (notify) {
      try {
        Promise.resolve(notify(kind, { id, ...payload })).catch((err) => log('notify failed:', err?.message ?? err))
      } catch (err) {
        log('notify threw:', err?.message ?? err)
      }
    }
    return id
  }
  // A setup problem is a standing condition, not a per-tick event. While the
  // same message is still unanswered, repeating it every tick buries the
  // checkpoints a human can actually act on (a workspace-less campaign once
  // raised eight identical ones in four minutes). Answering it re-arms it.
  const raiseSetup = (payload) => {
    if (setupAlreadyRaised(view.state, payload?.message)) return null
    return raise('setup', payload)
  }

  if (state.budget.roundsUsed >= state.budget.rounds) {
    runtime.append(view, 'campaign.status', { status: 'converged', reason: 'round budget exhausted' }, 'system')
    return
  }
  // The folded counter (`spentUsd`) is only as good as the `budget.spent`
  // events a campaign happened to write: a ledger from before that event
  // existed, or one whose fold never landed before a crash, reports zero while
  // the attempt records already prove money was spent. Take the larger of the
  // two rather than adding them — they are two views of the same spend, so
  // summing would double-count a healthy ledger.
  const recordedSpend = campaignUsage(state.rounds).usd
  const spentUsd = Math.max(Number(state.budget.spentUsd) || 0, recordedSpend)
  // Preflight: money already spent is not the whole question. A campaign at 90%
  // of its cap used to dispatch another round and blow straight through it. The
  // best available predictor of the next round is this campaign's own measured
  // mean (0 when it has never measured one — an empty ledger must not invent a
  // cost and block the first round).
  const capUsd = Number(state.budget.usd)
  const estimatedUsd = estimatedRoundCost(state.rounds)
  const projectedUsd = Math.round((spentUsd + estimatedUsd) * 1e6) / 1e6
  const exhausted = spentUsd >= capUsd
  const unaffordable = estimatedUsd > 0 && Number.isFinite(capUsd) && projectedUsd > capUsd + 1e-9
  // Money is only half of what a round consumes: the provider meters tokens
  // even when the dollars still fit, so a campaign can sit inside its USD cap
  // and be out of the allowance its account actually sells. The token cap has
  // the same shape as the dollar one: spend comes from the round ledger's
  // measured `tokens`, the estimate is their mean, and a campaign that has
  // measured nothing projects nothing — 0 means unknown, never free and never
  // empty, so the first round is never blocked by a cap it cannot reason about.
  const rawTokenCap = state.budget.tokens
  const capTokens = rawTokenCap == null ? NaN : Number(rawTokenCap)
  const hasTokenCap = Number.isFinite(capTokens)
  const spentTokens = recordedRoundTokens(state.rounds)
  const estimatedTokens = estimatedRoundTokens(state.rounds)
  const projectedTokens = spentTokens + estimatedTokens
  const tokensMeasured = spentTokens > 0 || estimatedTokens > 0
  const tokensExhausted = hasTokenCap && tokensMeasured && spentTokens >= capTokens
  const tokensUnaffordable = hasTokenCap && tokensMeasured && projectedTokens > capTokens
  const hitTokens = tokensExhausted || tokensUnaffordable
  if (exhausted || unaffordable || tokensExhausted || tokensUnaffordable) {
    // Close the round out explicitly before stopping the campaign: a round that
    // silently vanishes leaves the ledger ambiguous about why no work started.
    // Both projections travel on the record whichever cap fired, so a reader
    // can see the whole affordability picture without replaying the preflight.
    runtime.append(
      view,
      'round.finished',
      {
        n,
        status: 'budget',
        score: null,
        promoted: false,
        // Planning never began: nothing was skipped, so the flag is a real false.
        planTimedOut: false,
        planMode,
        reason: hitTokens ? 'tokens' : 'usd',
        spentUsd,
        estimatedUsd,
        projectedUsd,
        spentTokens,
        estimatedTokens,
        projectedTokens,
      },
      'system',
    )
    runtime.append(
      view,
      'campaign.status',
      { status: 'converged', reason: hitTokens ? 'token budget exhausted' : 'cost budget exhausted' },
      'system',
    )
    const usdMessage = exhausted
      ? `spend $${spentUsd.toFixed(4)} reached cap $${state.budget.usd}`
      : `spend $${spentUsd.toFixed(4)} + estimated round $${estimatedUsd.toFixed(4)} would cross cap $${state.budget.usd}`
    const tokenMessage = tokensExhausted
      ? `tokens ${spentTokens} reached cap ${capTokens}`
      : `tokens ${spentTokens} + estimated round ${estimatedTokens} would cross cap ${capTokens}`
    raise('budget', {
      message: hitTokens ? tokenMessage : usdMessage,
      spentUsd,
      estimatedUsd,
      projectedUsd,
      spentTokens,
      estimatedTokens,
      projectedTokens,
      ...(hasTokenCap ? { capTokens } : {}),
    })
    return
  }
  const tasks = state.evalset.tasks.filter((t) => !state.evalset.holdout.includes(t.id))
  if (!tasks.length) {
    raiseSetup({ message: 'no evaluation tasks registered' })
    return
  }
  const picked = pickTask(tasks, state.rounds, { round: n })
  let task = picked.task
  if (!task && picked.allSolved) {
    // A direct call to runRound is an explicit request for one round. The
    // campaign loop avoids this case (tickCampaign finishes a solved campaign
    // first), so honour the request: rotate over the full pool and let the gate
    // report the no-gain instead of returning before the round exists.
    task = pickTask(tasks, [], { round: n }).task
  }
  if (!task) {
    raiseSetup({ message: 'no task available for this round' })
    return
  }
  const acceptance = acceptanceVerifier({ task, chain })
  // A campaign may make the autopilot guard the tail of its own verify command.
  // The verifier then produces exactly the verdict the guard would reproduce, so
  // the guard clause is not spawned a second time after the patch lands. The
  // clause is also removed from the command the verifier is handed — that is
  // what makes the reuse real rather than a second run under a different name.
  const verifyGuard = state.autopilot?.enabled === true && state.autopilot.guard ? String(state.autopilot.guard) : null
  const guardReusedByVerifier = Boolean(verifyGuard && acceptance.spec && guardIsPartOf(acceptance.spec.cmd, verifyGuard))
  const acceptanceSpec = guardReusedByVerifier
    ? { ...acceptance.spec, cmd: stripGuardClause(acceptance.spec.cmd, verifyGuard) }
    : acceptance.spec
  // The brief still names the whole acceptance command: the guard is part of the
  // criteria the worker must satisfy, even when the loop does not spawn it twice.
  const verifyCmd = acceptance.spec?.cmd || 'echo no-verifier && exit 1'
  let candidates = Math.max(1, Math.min(4, Number(policy.candidates ?? chain.params?.candidates) || 1))
  // Sampling a second candidate cannot beat a first one that already scores
  // 1.0, so `cascade` buys the next opinion only while the result leaves room
  // to improve. Read from the config directly, not from `effectivePolicy`:
  // policy normalization is a whitelist and would silently drop the mode. The
  // default stays `parallel`, so every existing campaign is unchanged.
  //
  // Three sources, in order: an explicit setting always wins; otherwise a
  // campaign may opt into reading its own record (`autoCandidateMode`), which
  // only infers `cascade` when its recent rounds show a second opinion never
  // mattered; otherwise `parallel`. The source travels on `round.finished` so an
  // inferred mode is never passed off as something the operator configured.
  const configuredMode = config.loopPolicy?.candidateMode
  let candidateModeSource =
    configuredMode === 'cascade' || configuredMode === 'parallel'
      ? 'config'
      : config.loopPolicy?.autoCandidateMode === true
        ? 'auto'
        : 'default'
  let candidateMode =
    candidateModeSource === 'config'
      ? configuredMode
      : candidateModeSource === 'auto'
        ? adaptiveCandidateMode(state.rounds)
        : 'parallel'
  // A priced refusal moves *when* the second candidate is bought, never whether
  // it may be. Refusing outright saved $1.6054 on the record and lost 17
  // promotions ($0.7954 of verified work); buying the same opinion on demand
  // saved $0.7912 and lost none. So the count stands and the mode becomes
  // `cascade`, with the evidence named on the round.
  const buyLate = () => {
    if (candidateMode === 'cascade') return
    candidateMode = 'cascade'
    candidateModeSource = 'evidence'
  }
  // A priced hedge, not a habit: when the campaign's own record says a second
  // opinion is not worth buying up front, buy it late instead and name the
  // evidence that decided it. `secondCandidate: 'always'` is an instruction and
  // is never overruled by statistics; a record that cannot price the hedge
  // leaves the configured count and mode untouched.
  const secondCandidatePreference = policy.secondCandidate ?? config.loopPolicy?.secondCandidate
  let secondCandidate = null
  if (secondCandidatePreference !== 'always') {
    const priced = secondCandidateGate(state.rounds)
    if (priced) {
      secondCandidate = priced
      if (!priced.admit) buyLate()
    }
  }
  // The hedge that prices the second candidate is in dollars and score, so the
  // planner needs the task's own odds and the campaign's own clock. Ask it only
  // when the record can answer both — how often this task has solved, and how
  // much wall-clock budget is left — because an unmeasured input is not
  // permission to drop a candidate. The answer can only lower the configured
  // count: a campaign that asked for one candidate cannot have a second bought
  // back by arithmetic.
  let candidatePlan = null
  const priorSolveRate = taskSolveRate(state.rounds, task.id, n)
  const budgetLeftMs = budgetLeftMsOf(state)
  if (secondCandidatePreference !== 'always' && priorSolveRate !== null && budgetLeftMs !== null) {
    candidatePlan = planCandidates({
      pSolve: priorSolveRate,
      // A solve is worth at least the round's promotion threshold: below it the
      // gate would not promote the patch at all.
      gainIfSolved: Number(policy.minGain) > 0 ? Number(policy.minGain) : 1,
      extraCostUsd: candidateCostUsd(state.rounds),
      tailMs: candidateTailMs(state.rounds, config),
      budgetLeftMs,
      max: candidates,
    })
    // The plan answers when to buy, not how many: a refusal is bought late.
    if (candidatePlan.mode === 'cascade') buyLate()
  }
  // Which attempt gets the lessons rotates with the round, so the control is
  // not always a1 (see src/runtime/exposure.js).
  const exposed = exposeIndexes(candidates, n)
  const workspace = state.workspace
  if (!workspace) {
    raiseSetup({ message: 'campaign has no workspace' })
    return
  }

  if (leanSpecOf(task) && config.lean?.enabled !== false) {
    const probe = runtime.leanProbe?.() || { available: false, install: null }
    if (!probe.available) {
      raiseSetup({
        message: `task ${task.id} declares a Lean claim but no Lean toolchain was found; install it or drop the claim`,
        install: probe.install ?? null,
      })
      return
    }
  }

  // Whether this round was handed the previous one's breakage is a fact a
  // ledger should be able to state, not something a reader reconstructs from
  // the worker's session file. `live-report.mjs` checks it.
  const handedFailure = lastFailure(state)
  runtime.append(view, 'round.started', {
    n,
    taskId: task.id,
    chainVersion: state.chain.activeVersion,
    previousFailure: handedFailure ? { reason: handedFailure.reason, chars: String(handedFailure.detail ?? '').length } : null,
  }, 'system')
  log(`round ${n} starting on task ${task.id}, ${candidates} candidate(s)`)
  const roundStartedAt = Date.now()
  let verifierRuns = 0
  let verifierMs = 0
  // Wall time spent in the pre-map nodes (planning). Kept separate from the
  // round clock so `planMs` + candidate time + verifier time is legible.
  let planMs = 0
  // True only when this round's planner hit its own deadline. It travels on
  // `round.finished` so "planned nothing" is distinguishable from "planned well".
  let planTimedOut = false
  // Whether the round's planner actually handed the workers something to work
  // with. Null when the chain has no planner (nothing was bought), false when it
  // was bought and came back empty, true when at least one finding reached the
  // briefs. Without this the ledger cannot tell a planner that helped from one
  // that burned a deadline and returned nothing — measured over 117 instrumented
  // rounds here, that silent bucket is 46 rounds (39%), larger than the timed-out
  // one everyone was watching.
  let planUsable = null
  // What the research leg did this round. Declared up here so the early exits
  // (exhausted, budget, error) record the same shape as a normal finish: a leg
  // that only appears on successful rounds is a leg no ledger can audit.
  let research = researchSketch({ ok: false, code: 'not-run' }, { mode: researchMode })

  const attempts = []
  const board = boardPath(view.dir, n)
  const plan = []
  for (let i = 1; i <= candidates; i += 1) plan.push({ i, attemptId: `r${n}a${i}` })
  const holdoutFamilies = (state.evalset.holdout || []).slice(0, 50)
  // The cheap stage is only a discount if it ranks like the expensive one. The
  // check reads this campaign's own record, so a proxy that has been pointing
  // the wrong way turns screening off even though the task still declares one
  // and the config still enables it. A short record is not a pattern: it says
  // halving stays on and says why.
  const fidelity = fidelityCheck(view.state?.rounds, {
    window: config.halving?.fidelityWindow ?? 5,
    minAgreement: config.halving?.fidelityAgreement ?? 0.6,
  })
  const screening = screenEnabled({
    task,
    config: { ...config, halving: { ...config.halving, enabled: policy.halving && fidelity.halving } },
    candidates,
  })
  // What this round could spend on candidates at all. The freed shares are a
  // fraction of a real ceiling, not a made-up 1.0: a campaign with $4 left pays
  // $1 per candidate, and a dropped candidate frees $1 of it.
  const halvingCeiling = Math.max(0, (Number(state.budget?.usd) || 0) - spentUsd)
  const schedule = screening
    ? halvingPlan({
        candidates,
        eta: config.halving?.eta ?? 2,
        maxUsd: halvingCeiling,
        keepRatio: config.halving?.keepRatio,
        // Off by default: a plan that keeps the money is the prefilter this
        // round has always run. On, the dropped candidates' shares are handed to
        // the survivors and the plan says so (`kind: 'halving'`).
        returnToSurvivors: config.halving?.returnToSurvivors === true,
      })
    : halvingPlan({ candidates: 1, maxUsd: halvingCeiling, returnToSurvivors: config.halving?.returnToSurvivors === true })
  const screenInfo = new Map()
  let survivors = plan.map((p) => p.attemptId)
  // What the cheap stage did, written down so a later reader does not have to
  // infer a schedule from a spend total: which candidates were screened, which
  // it kept, and what the kept set was allowed to spend.
  let screenedIds = []
  let keptIds = []
  let best = null
  // Recorded on `round.finished` so a cheaper round says what it did not buy.
  let skippedCandidates = 0
  // Candidates whose session was stopped because a sibling had already solved
  // the task. Counted separately from skippedCandidates: they were dispatched,
  // and their records carry the evidence they had produced up to the stop.
  let abortedCandidates = 0
  const modeRecord = () => ({
    candidateMode,
    candidateModeSource,
    candidatesPlanned: candidates,
    skippedCandidates,
    abortedCandidates,
    planMode,
    // The read this round bought (or the reason it did not). On every finish,
    // including the early exits, so "did not read" is a recorded fact and not
    // an absent field.
    research,
    // The arm this round was assigned, when the campaign is running a trial. The
    // arm is recorded rather than inferred from `research.mode`, because a round
    // in the reading arm can fail to read (no web, no question) and it still has
    // to count in the arm it was assigned to.
    ...(trialArm ? { researchTrial: { arm: trialArm, seed: config.research?.trialSeed ?? 'research-trial' } } : {}),
    // The deadline the planner actually ran under, so a reader can tell "it ran
    // out of the time it was given" from "it was given a shorter leash today".
    planBudgetMs: planTimeoutMs,
    ...(secondCandidate ? { secondCandidate } : {}),
    // The count decision and why, so a round that planned one candidate says
    // which constraint bought the refusal rather than leaving it to inference.
    ...(candidatePlan ? { candidatePlan } : {}),
  })

  // ReAct's first half: read before writing. The question comes from the record
  // (a stuck signature, an open question, or the task), the answer is quoted
  // verbatim into the brief, and nothing here may fail the round: a leg that can
  // fail a round is worse than no leg at all.
  let researchFindings = []
  // Which ledger question this round's read was charged to, so the ledger
  // can prefer the questions nobody has spent a read on (`questionFor`).
  let researchQuestionId = null
  // The campaign's read allowance, not just this round's mode: a leg the worker
  // never reaches for should stop being bought after a few rounds, and
  // `config.research.maxRounds` was documented for that and read by nothing.
  const legAllowance = legBudget({ mode: researchMode, rounds: state.rounds, config: config.research, assigned: Boolean(trialArm) })
  if (!legAllowance.buy && researchMode !== 'off') {
    research = researchSketch({ ok: false, code: 'budget-spent' }, { mode: researchMode })
    log(`research leg skipped: ${legAllowance.reason}`)
  }
  if (researchMode !== 'off' && legAllowance.buy) {
    const researchStartedAt = Date.now()
    try {
      // The library first: it is free, deterministic, and already in the tree.
      // The web is the fallback, not the default. A round that read two pages
      // from `research/out` cost nothing and can be re-derived from committed
      // bytes; the same read through `ctx.web` costs a network round trip and a
      // 404 rate high enough that four of nine gap rounds read nothing at all
      // (2026-11-26 audit).
      // Where the records are: the campaign's workspace, then the loom home.
      // Reading `runtime.home` alone finds nothing on this install (`~/.dsh/loom`
      // holds ledgers, not `research/out`), and a leg with no library is
      // indistinguishable from a leg that preferred the web.
      const library = [
        ...localLibrary(state.workspace),
        ...localLibrary(runtime.home),
      ]
      const source = preferredSource({ library, web: svc(runtime.ctx, 'web') })
      const canSearch = library.length > 0 || Boolean(svc(runtime.ctx, 'web')?.search)
      const lastRound = (state.rounds || []).filter((r) => r && r.taskId === task.id).at(-1) ?? null
      let ledger = []
      try {
        ledger = researchQuestions(runtime.home).filter((q) => q.status === 'open')
      } catch {
        ledger = []
      }
      // `rounds` lets the leg skip a ledger question an earlier round already
      // asked: two campaigns asked the same R1 question on 2026-11-26.
      const asked = questionFor({ task, lastRound, openQuestions: ledger, rounds: state.rounds })
      researchQuestionId = asked?.id ?? null
      if (!canSearch) {
        research = researchSketch(
          { ok: false, code: 'web-unavailable' },
          { mode: researchMode, question: asked?.question, from: asked?.from },
        )
      } else if (!asked) {
        research = researchSketch({ ok: false, code: 'no-question' }, { mode: researchMode })
      } else {
        const legTimeout = Number(config.research?.timeoutMs)
        const bounded = await withDeadline(() => runResearch(
          {
            question: asked.question,
            depth: config.research?.depth ?? 'quick',
            // `quick` fetches nothing on its own; a read that quotes snippets is
            // a search, not a read. The leg overrides the page count explicitly.
            fetchTop: Number.isFinite(Number(config.research?.fetchTop)) ? Number(config.research.fetchTop) : 2,
          },
          {
            // Positional, because `preferredSource` wraps both call sites that
            // already exist: `runResearch` calls `search(query, opts)` and reads
            // `res.sources`; a provider answers `{results}`. Adapting here keeps
            // the adapter honest instead of guessing on every call.
            search: (query, opts) => source.search(query, { maxResults: Math.max(1, Number(opts?.maxResults) || 8) }),
            fetchPage: (url) => source.fetchPage(url),
          },
        ), legTimeout)
        // A leg that ran out of clock and a leg that broke are different facts;
        // reporting the first as the second sends the next round hunting a bug
        // in code that is fine.
        const result = bounded.ok ? bounded.value : { ok: false, code: bounded.timedOut ? 'leg-timeout' : 'leg-failed' }
        if (!bounded.ok) log(`research leg ${bounded.timedOut ? 'timed out' : 'failed'}: ${bounded.reason}`)
        researchFindings = findingsFrom(result, { max: config.research?.maxFindings ?? 4 })
        research = researchSketch(result, {
          mode: researchMode,
          question: asked.question,
          from: asked.from,
          ms: Date.now() - researchStartedAt,
        })
        // Which source answered, so "read two pages" can be told apart from
        // "read two pages of the repository's own library".
        research.source = source.source()
      }
    } catch (err) {
      research = researchSketch(
        { ok: false, code: 'leg-failed' },
        { mode: researchMode, ms: Date.now() - researchStartedAt },
      )
      log('research leg failed:', err?.message ?? err)
    }
    if (research.skipped) log(`research leg skipped: ${research.skipped}`)
    // The spend is a fact even when the round dies later, so it is written
    // here rather than with the outcome. `used` and `promoted` are filled
    // in by a second event once the gate has spoken; a read counts once.
    if (!research.skipped && research.mode !== 'off' && researchQuestionId) {
      try {
        recordQuestionRead(runtime.home, {
          id: researchQuestionId,
          campaign: state.id,
          round: n,
          used: research.used,
          promoted: null,
        })
        runtime.append(view, 'question.read', {
          id: researchQuestionId,
          question: research.question ?? null,
          campaign: state.id,
          round: n,
          read: research.read ?? 0,
          used: research.used ?? null,
        }, 'system')
      } catch (err) {
        log('recording the read failed:', err?.message ?? err)
      }
    }
  }
  try {
    // Shared reconnaissance first: these nodes are the work that makes the
    // parallel attempts smart, and their findings reach every worker brief.
    // A chain without one dispatches exactly as it always did.
    // Planning is bought per policy. When the mode is 'off' the whole pre-map
    // stage is skipped — no dispatch, no throwaway worktree, no cache lookup —
    // and the round records a real 0 ms instead of clock noise.
    const planNodes = planMode === 'off' ? [] : preMapAgentNodes(chain)
    let planFindings = []
    if (planNodes.length) {
      const planStartedAt = Date.now()
      const planResult = await runPreMapNodes({
        runtime,
        view,
        state,
        config,
        dispatcher,
        task,
        chain,
        round: n,
        planTimeoutMs,
        models,
        log,
      })
      planFindings = planResult.findings
      planTimedOut = planResult.planTimedOut
      planMs = Math.max(0, Date.now() - planStartedAt)
      planUsable = Array.isArray(planFindings) && planFindings.length > 0
    }
    if (screening) {
      const results = []
      for (const p of plan) {
        const res = await screenCandidate({ runtime, view, state, config, dispatcher, task, attemptId: p.attemptId, workerId, models, log })
        screenInfo.set(p.attemptId, res)
        results.push({ id: p.attemptId, ok: res.ok, score: res.ok ? Number(res.rank) || 0 : -1 })
      }
      const picked = pickSurvivors(results, { keepRatio: config.halving.keepRatio })
      survivors = picked.survivors.length ? picked.survivors : [plan[0].attemptId]
      screenedIds = results.map((r) => r.id)
      keptIds = [...survivors]
      // The share one candidate was holding, and what was handed on. With
      // `returnToSurvivors` off this is the prefilter we always ran: the plan
      // prices its first rung as the whole ceiling and nothing is reallocated,
      // so `reallocUsd: 0` stays the honest record. With it on the plan names
      // the per-candidate share outright and every dropped candidate hands
      // exactly that share to the survivors.
      const share =
        schedule?.kind === 'halving'
          ? Number(schedule?.shareUsd) || 0
          : Number(schedule?.rungs?.[0]?.costUsd) || 0
      const reallocPerDrop = schedule?.kind === 'halving' ? share : 0
      for (const id of picked.dropped) {
        const rec = {
          id,
          round: n,
          chainVersion: state.chain.activeVersion,
          branch: `loom/${state.id}/${id}`,
          worktree: join(runtime.home, 'worktrees', state.id, id),
          verifierOk: false,
          score: 0,
          screenedOut: true,
          screen: screenInfo.get(id),
          // What the dropped candidate's share of the ceiling was worth, and
          // where it went: to the survivors when the round returns it, nowhere
          // when the flag is off.
          freedUsd: Math.round(share * 1e6) / 1e6,
          reallocUsd: Math.round(reallocPerDrop * 1e6) / 1e6,
          halvingKind: schedule?.kind ?? 'prefilter',
          // The screen paid for this candidate, so the round's cost carries it.
          costUsd: Number(screenInfo.get(id)?.costUsd) || 0,
          tokens: screenInfo.get(id)?.tokens ?? null,
          error: 'screened out before the real attempt',
          durationMs: 0,
        }
        attempts.push(rec)
        runtime.append(view, 'attempt.finished', rec, 'system')
        log(`round ${n}: ${id} screened out (${picked.keep} kept)`)
      }
    }
    // Candidates are independent — own worktree, own session, own verifier — so
    // the only thing that ever made a round cost the sum of their runs was this
    // loop awaiting each one. Dispatch them through a pool capped at
    // session.maxConcurrent; a cap of 1 keeps the old sequential behaviour, and
    // no configured cap means "run them all" rather than "never dispatch".
    const dispatchPlan = plan.filter((p) => survivors.includes(p.attemptId))
    // The screen ranked the survivors; buy the one it liked best first. Ties keep
    // plan order (V8 sort is stable), so a campaign without verdicts is unchanged.
    if (screening) {
      dispatchPlan.sort(
        (a, b) => (screenInfo.get(b.attemptId)?.rank ?? 1) - (screenInfo.get(a.attemptId)?.rank ?? 1),
      )
    }
    // Cascade is serial by definition: the whole saving comes from deciding
    // after one candidate rather than buying both at once. A screened round is
    // serial for the same reason: the next survivor is only worth buying if the
    // best-ranked one failed, and at that point we know.
    const limit = screening || candidateMode === 'cascade' ? 1 : dispatchLimit(config, dispatchPlan.length)
    const records = new Map()
    // The abort hooks the dispatcher hands each running attempt in `onStart`.
    // A candidate that satisfies the task outright uses them to stop its
    // siblings instead of paying for sessions whose result the gate cannot use.
    const aborts = new Map()
    const stoppedBySibling = new Set()
    let solvedBy = null
    const stopForSibling = (id, abort) => {
      // A dispatcher that never registers a hook (a plain embedder) simply
      // keeps its candidates: stopping is an optimisation, not a requirement.
      if (typeof abort !== 'function') return
      stoppedBySibling.add(id)
      try {
        abort()
      } catch {
        /* the child may have finished between the check and the call */
      }
    }
    const runCandidate = async ({ i, attemptId }) => {
      const wtPath = join(runtime.home, 'worktrees', state.id, attemptId)
      const branch = `loom/${state.id}/${attemptId}`
      const startedAt = Date.now()
      // The exposed candidate sees the lessons; every other candidate is the
      // control. Rotating the exposed index is what turns the paired delta into
      // evidence about the lesson instead of about the a1/a2 slot.
      const treated = exposed.includes(i - 1)
      const phase = treated ? 'exploit' : 'explore'
      let record = {
        id: attemptId,
        round: n,
        chainVersion: state.chain.activeVersion,
        branch,
        worktree: wtPath,
        verifierOk: false,
        score: 0,
        error: null,
        phase,
        screened: screening ? screenInfo.get(attemptId) ?? null : null,
      }
      try {
        const base = await headCommit(workspace).catch(() => null)
        await createWorktree({ repo: workspace, dir: wtPath, branch })
        const notes = readNotes(board, { kinds: ['obstacle', 'finding'], limit: 5, excludeAttempt: attemptId })
        // The pool is the campaign's own lessons plus the ones other campaigns
        // have already paid for. A borrowed lesson still has to pass the same
        // route and notWhen checks; being global is not a qualification.
        const localLessons = state.lessons || []
        const seenLessons = new Set(localLessons.map((l) => l.id))
        const globalLessons = runtime.home
          ? readGlobalLessons(runtime.home).filter((l) => !seenLessons.has(l.id))
          : []
        const lessonPool = localLessons.concat(globalLessons)
        // The shape of the last completed round on this campaign: what kind of
        // failure we are in *now*. Empty on the first round, which is why a
        // shape match is never the only route into a brief.
        const lastShape = [...(state.rounds || [])].reverse().find((r) => Array.isArray(r.shape))?.shape ?? []
        // Retirement has to run somewhere, and this is the only place a brief is
        // built. A lesson whose trial lost, whose clock ran out, or whose claim
        // says nothing was done is dropped from the pool here, with the
        // reason recorded: leaving `pruneLessons` uncalled made every one of those
        // rules a function nobody ran, so a lesson that had already lost its trial
        // kept taking a slot in every later brief.
        const pruning = pruneLessons(lessonPool, { round: n, max: 500 })
        for (const gone of pruning.details) {
          const known = (state.lessons || []).find((l) => l.id === gone.id)
          if (!known || known.status !== 'active') continue
          runtime.append(view, 'lesson.retired', { id: gone.id, reason: gone.reason }, 'system')
        }
        const lessons = treated && policy.knowledge && config.knowledge?.enabled
          ? selectLessons(pruning.kept, {
              round: n,
              task: { ...task, shape: lastShape },
              phase,
              limit: config.knowledge.maxShown,
              excludeFamilies: holdoutFamilies,
              allowAnalogies: true,
              allowProcedures: true,
            })
          : []
        // A showing is the denominator of the trial. It is recorded here, not
        // when the lesson was created, so a lesson that never reaches a worker
        // is never blamed for a loss it could not have caused.
        //
        // A *borrowed* lesson was never folded into this campaign's ledger, so a
        // showing for it would increment nothing: the trial would read zero
        // forever even while the lesson steered every round. Fold the borrow in
        // first, under the same id, so the denominator and the later win/loss
        // credits land on the record this campaign can actually report.
        for (const lesson of lessons) {
          if (lesson.analogy || lesson.kind === 'procedure') {
            if (!seenLessons.has(lesson.id)) {
              runtime.append(view, 'lesson.added', { lesson, fromGlobal: true }, 'system')
              seenLessons.add(lesson.id)
            }
            runtime.append(view, 'lesson.shown', { id: lesson.id, round: n, analogy: lesson.analogy === true }, 'system')
          }
        }
        // The deadline is decided before the brief so the brief can state it.
        // It is written on the lease and the `attempt.deadline` event below, so
        // an interrupted attempt leaves behind the minute it was owed to end by
        // instead of a window reconstructed later.
        const timeoutMs = config.session.attemptTimeoutMs
        let brief = attemptBrief({
          chain,
          state,
          task,
          verifyCmd,
          verifyHidden: task.verify?.hidden === true,
          worktree: wtPath,
          attemptId,
          index: i,
          total: candidates,
          notes,
          lessons,
          plan: planFindings,
          research: researchFindings,
          budgetMs: timeoutMs,
          nodePath: nodeHintPath,
        })
        let retried = null
        const deadlineAt = Date.now() + timeoutMs
        record = { ...record, timeoutMs, deadlineAt }
        runtime.append(view, 'attempt.deadline', { round: n, attemptId, timeoutMs, deadlineAt }, 'system')
        writeLease(view.dir, { attemptId, round: n, deadline: deadlineAt })
        // A task that never said it needs a shell does not get one (see
        // src/dispatch/privilege.js). The decision is recorded on the attempt and
        // enforced on the child session the host hands back, because that id is
        // all the tool guard ever sees.
        const privileges = privilegesFor(task, config)
        // The workflow the operator switched on, or null when the switch is off.
        // Null is the point: a campaign that never asked for a stage plan
        // dispatches and records exactly what it did before this existed.
        // A campaign may opt into executing this run's arm. Recording an arm
        // and running it are two permissions, and the install default is off.
        // The campaign's own word is strongest: `state.policy.armExecution` is
        // the operator's latest instruction for this campaign; when it is absent
        // the install config decides. Resolved once, so the plan below cannot
        // read two sources and pick differently.
        const campaignArm = state?.policy && typeof state.policy === 'object' ? state.policy.armExecution : null
        // Which harnesses this machine can actually start. "Allowed" is the
        // page's preference and it is checked in `harnessFor`; this is the fact
        // underneath it, and only the round path has the environment to ask.
        // A page may switch on `agy` before its binary exists, and a plan that
        // named it would record a route nothing could drive.
        const routableHarnesses = ARM_NAMES.filter((arm) => {
          if (arm === 'dsh') return true
          try {
            return cliRoute(arm, { env: process.env, home: homedir() }).routable === true
          } catch {
            return false
          }
        })
        const armWanted = executionWanted({
          campaignOverride: campaignArm,
          install: config.session?.dispatch?.armExecution,
        })
        // The worker node is the one that writes, so its stage comes from the
        // task's own kind, not from the chain node's name.
        // Resolved into the config itself rather than passed around: the plan
        // reads `armExecution` from one place, so a campaign's 'off' cannot lose
        // to an install-level 'execute' by being left out of the overlay.
        const planConfig = {
          ...config,
          session: {
            ...config.session,
            dispatch: {
              ...config.session?.dispatch,
              armExecution: armWanted ? 'execute' : 'off',
              routable: routableHarnesses,
              // One group for every role, for the length of a campaign: this is
              // the A/B switch the routing question needs, and it is a policy
              // field so two campaigns can answer it side by side.
              models: {
                ...config.session?.dispatch?.models,
                plan: policy.modelPlan ?? config.session?.dispatch?.models?.plan ?? null,
              },
            },
          },
        }
        // Where the role list comes from. `ssf` reads the change's own tasks.md
        // (read-only, no subprocess), so a change that has already reviewed can
        // stop paying for a review it does not need; `static` keeps the measured
        // table as the only voice. Absent tasks.md is a silence, and a silence
        // falls back to the table rather than hiring nobody.
        let planRoles = null
        const planSource = policy.planSource === 'ssf' ? 'ssf' : 'static'
        if (planSource === 'ssf') {
          try {
            const declared = ssfPlan({ dir: state.workspace, doctor: false })
            planRoles = declared.available && declared.roles.length ? declared.roles : null
          } catch {
            planRoles = null
          }
        }
        const stagePlan = planStages({ task, config: planConfig, role: 'worker', planRoles })
        const deniedShellSessions = []
        // Every session this attempt starts is registered here, because the
        // abort hook is the only lever a sibling has on a running candidate.
        const startedHook = ({ sessionId, abort, deadline }) => {
          updateLease(view.dir, attemptId, { sessionId, deadline })
          if (!privileges.shell) {
            const key = shellPrivileges.deny(sessionId, privileges.reason)
            if (key) deniedShellSessions.push(key)
          }
          aborts.set(attemptId, abort)
          runtime.watchAttempt({ attemptId, sessionId, abort, deadline, campaign: state.id, round: n })
          // The winner may have crossed the line while this session was still
          // starting; stop it now rather than pay for a run it cannot affect.
          if (solvedBy && solvedBy !== attemptId) stopForSibling(attemptId, abort)
        }
        let runRes = await dispatcher.run(brief, {
          cwd: wtPath,
          timeoutMs,
          // The label names the chain node the attempt implements; the
          // campaign already owns this parent, so repeating its id would only
          // crowd out the part a reader cannot recover from the brief — which
          // node of the chain produced this dispatch.
          label: `loom:${workerId}:r${n}a${i}`,
          // A routed stage may name its own model (a magpie routing group, which
          // is the gateway's Auto); otherwise the campaign's worker model stands.
          model: stagePlan?.model ?? (config.models.worker || null),
          models,
          onStart: startedHook,
          // A stage with no configured preset dispatches none: the campaign's own
          // preset applies, exactly as it did before this switch existed.
          ...(stagePlan?.preset ? { preset: stagePlan.preset } : {}),
          // Executing the arm is a separate permission from naming it (see
          // src/dispatch/arms.js); `armExecution` is what turns one into the other.
          ...(stagePlan ? { arm: stagePlan.armTarget, armExecution: stagePlan.execute ? 'execute' : null } : {}),
          // The provider catalog can lag the gateway; the fallback is the same
          // group's own free route, passed with the request so the record can
          // say which slug actually ran.
          ...(stagePlan?.modelFallbacks?.length ? { modelFallbacks: stagePlan.modelFallbacks } : {}),
          // The third dimension: how hard this stage is asked to think. Threaded
          // to the harness that takes a level, and recorded either way so a
          // reader can tell a plan of "high" from a run of "high".
          ...(stagePlan?.thinking ? { thinking: stagePlan.thinking } : {}),
        })
        // The child is disposed by now, so the denial has nothing left to guard:
        // leaving it in the map would refuse a later attempt that reused the id.
        for (const key of deniedShellSessions) shellPrivileges.release(key)
        // A context overflow is a packaging problem, not a code problem: the
        // child never got to work. Retry once with a brief that carries less
        // (no notes, no lessons, no plan) before writing the attempt off.
        let outcomeKind = runRes.failureKind ?? classifyResult(runRes)
        if (outcomeKind === 'context') {
          retried = 'smaller-brief'
          const remainingMs = Math.max(1000, deadlineAt - Date.now())
          const smaller = attemptBrief({
            chain,
            state,
            task,
            verifyCmd,
            verifyHidden: task.verify?.hidden === true,
            worktree: wtPath,
            attemptId,
            index: i,
            total: candidates,
            notes: [],
            lessons: [],
            plan: [],
            maxChars: Math.max(1200, Math.floor(brief.length * 0.5)),
            // The retry runs under what is left of the same clock.
            budgetMs: remainingMs,
            nodePath: nodeHintPath,
          })
          log(`attempt ${attemptId}: context overflow, retrying with a ${smaller.length}-char brief`)
          brief = smaller
          writeLease(view.dir, { attemptId, round: n, deadline: Date.now() + timeoutMs })
          runRes = await dispatcher.run(brief, {
            cwd: wtPath,
            timeoutMs,
            label: `loom:${workerId}:r${n}a${i}:retry`,
            model: config.models.worker || null,
            models,
            onStart: startedHook,
          })
        }
        if (retried) outcomeKind = runRes.failureKind ?? classifyResult(runRes)
        // Did the dispatcher stop this child on the clock, or did the child come
        // back on its own and only then get written off? The distinction decides
        // whether work already in the worktree may be salvaged below: a stopped
        // child left its tree behind at the deadline, while a late claim is an
        // attempt that ignored the budget and must not be rewarded for it.
        const stoppedByDeadline = runRes.timedOut === true
        // The round decides what counts as finished, not the dispatcher. A child
        // that wakes up after `deadlineAt` and reports a completed turn has still
        // missed its budget: promoting it would make the deadline advisory, and a
        // stuck attempt could come back later and claim the round. Record a late
        // "ok" as a timeout so the verifier's verdict cannot outrank the clock.
        // Failures keep their own kind (exhaustion, a crash) instead of being
        // relabelled after the fact.
        if (Date.now() > deadlineAt && runRes.timedOut !== true && outcomeKind === 'ok') {
          outcomeKind = 'timeout'
          runRes = {
            ...runRes,
            timedOut: true,
            stopReason: 'timedOut',
            failureKind: 'timeout',
            error: runRes.error ?? `attempt answered after its ${timeoutMs}ms deadline`,
          }
        }
        runtime.unwatchAttempt(attemptId)
        aborts.delete(attemptId)
        // What the watchdog observed when it gave up: whether the session ever
        // advanced, and how long it had been quiet. 145 of 420 attempts died
        // without a diagnostic, and the decision about what to do next (rebuild,
        // retry, change provider) turns on this evidence -- which used to exist
        // only in memory for the seconds the round was finishing.
        //
        // Read the observation before the verdict: `stallReason` consumes the
        // watchdog bookkeeping, `stallEvidence` only looks at it.
        const heartbeat = typeof runtime.stallEvidence === 'function' ? runtime.stallEvidence(attemptId) : null
        const stall = heartbeat?.reason ?? runtime.stallReason(attemptId)
        // Two ways an attempt can be written off: the host stopped it, or this
        // round stopped it because a sibling already satisfied the task. The
        // second is not a failure, so it carries its own reason and the record
        // and the event agree on it. A sibling that finished its turn before the
        // abort landed completed normally, so it keeps its own evidence.
        const cancelledBySibling = stoppedBySibling.has(attemptId) && runRes.stopReason !== 'completed' && runRes.timedOut !== true
        // A branch stopped because a sibling solved the task is terminal, but it
        // is not a failure: write it as `node.cancelled` so a replay can tell an
        // abort from a death without reading attempt records, and a join that
        // needed it can treat the branch as settled instead of waiting forever.
        if (cancelledBySibling) {
          runtime.append(
            view,
            'node.cancelled',
            { id: `${workerId}:${attemptId}`, node: workerId, round: n, attemptId, reason: SOLVED_BY_SIBLING },
            'system',
          )
        }
        const abandoned = cancelledBySibling
          ? SOLVED_BY_SIBLING
          : runRes.stopReason === 'aborted' && !runRes.timedOut
            ? stall || 'interrupted'
            : null
        // `outcomeKind` came from the dispatcher, which only saw a session stop.
        // Where the round knows a sibling won, the ledger must not keep filing
        // that hand-off under `died`: relabel it with the classification the
        // whole campaign agrees on.
        if (cancelledBySibling) {
          const handOff = attemptOutcome({ stopReason: runRes.stopReason, solvedBy, attemptId })
          if (handOff.failureKind !== 'ok') outcomeKind = handOff.failureKind
        }

        // The patch is the candidate's evidence; hash it before the verifier so
        // a byte-identical candidate can inherit a verdict this campaign has
        // already paid for instead of spawning the command again.
        const patch = await makePatch({
          dir: wtPath,
          outFile: join(view.dir, 'artifacts', `r${n}a${i}.patch`),
          base: base ?? 'HEAD',
        }).catch(() => null)
        // The task's own verifier wins; a chain-level verifier is a fallback for
        // tasks that state no acceptance command. With neither, the attempt has
        // no proof and must fail closed instead of throwing.
        const verifierCwd = acceptance.source === 'chain' && acceptance.cwd ? resolve(wtPath, acceptance.cwd) : wtPath
        // An abandoned attempt's tree is unfinished work: verifying it would buy
        // a verdict the round cannot use, and could even score work the winner
        // already replaced. It keeps the patch and diff it had and stops there.
        const verified = abandoned
          ? { reused: false, skipped: true, verdict: abandonedVerdict(abandoned, verifierCwd) }
          : acceptanceSpec
            ? await verifyOnce({
                dir: view.dir,
                patchFile: patch?.path ?? null,
                keySuffix: `${acceptanceSpec.cmd}\n${acceptanceSpec.cwd ?? ''}\n${config.verify.timeoutMs ?? ''}`,
                cwd: verifierCwd,
                base,
                run: () => runVerifier(acceptanceSpec, { cwd: verifierCwd, timeoutMs: config.verify.timeoutMs, env: verifierEnv }),
              })
            : {
                reused: false,
                verdict: {
                  ok: false,
                  exitCode: null,
                  signal: null,
                  timedOut: false,
                  durationMs: 0,
                  stdout: '',
                  stderr: 'no verifier: the task has no verify.cmd and the chain defines no verifier node',
                  metrics: {},
                  command: null,
                  cwd: wtPath,
                },
              }
        const ver = verified.verdict
        // Only a real spawn is a verifier run; a reused (or skipped) verdict costs nothing.
        if (!verified.reused && !verified.skipped) {
          verifierRuns += 1
          verifierMs += Math.max(0, Number(ver.durationMs) || 0)
        }
        let lean = null
        if (!verified.skipped) {
          try {
            lean = await runTaskLeanGate({ task, config, worktree: wtPath })
          } catch (err) {
            lean = {
              ok: false,
              violations: [{ code: 'internal', detail: String(err?.message ?? err) }],
              axioms: null,
              durationMs: 0,
            }
          }
        }
        // A child that never finished its turn cannot have produced verified
        // work, even if the verifier happens to pass on an untouched tree. Only a
        // completed turn counts as evidence; everything else is a failed attempt.
        //
        // One exception, measured rather than assumed: when the dispatcher stopped
        // the child at its deadline (`stoppedByDeadline`), whatever is in the tree
        // is the work the budget already bought. Two live rounds threw away 1,203 s
        // that way — both stopped attempts had left patches that satisfy their own
        // spec. Refusing them does not enforce the budget (it is spent); it only
        // guarantees the round pays twice. So a stopped attempt whose tree verifies
        // is salvaged, and says so, so nothing downstream mistakes it for a clean win.
        const salvaged = stoppedByDeadline && outcomeKind === 'timeout' && ver.ok === true && (lean ? lean.ok : true)
        const gateOk = (ver.ok && (lean ? lean.ok : true) && outcomeKind === 'ok') || salvaged
        // A verifier run is a cost centre of its own: it is the part of the round
        // the agent cannot speed up. Record it so the efficiency leg has a number.
        // An abandoned attempt did not run the verifier, so it has no event.
        if (!verified.skipped) {
          runtime.append(
            view,
            'verifier.finished',
            {
              round: n,
              attemptId,
              ok: ver.ok === true,
              exitCode: ver.exitCode ?? null,
              timedOut: ver.timedOut === true,
              durationMs: verified.reused ? 0 : Math.max(0, Number(ver.durationMs) || 0),
              lean: lean ? lean.ok === true : null,
              command: ver.command ?? null,
              ...(verified.reused ? { reused: true } : {}),
            },
            'system',
          )
        }
        const diff = await diffStat({ dir: wtPath }).catch(() => ({ files: 0, insertions: 0, deletions: 0, filesChanged: [] }))
        // A verifier that printed `KILLRATE=0.31` measured something finer than
        // pass/fail, and the score should be that measurement. The reading is
        // taken from the stdout the verifier already produced — no extra run —
        // and `scoreSource` travels with the attempt so a later reader can tell
        // a kill rate from a binary verdict. A failed verifier is still 0: a
        // continuous reading does not rescue a patch that does not pass.
        const measuredMetrics = {
          ...(ver.metrics && typeof ver.metrics === 'object' ? ver.metrics : {}),
          ...verifyMetrics({ stdout: ver.stdout ?? '', status: ver.exitCode }).metrics,
        }
        const reading = gateOk ? scoreOf({ verifierOk: true, metrics: measuredMetrics }) : { score: 0, source: 'binary' }
        const score = reading.score
        const scoreSource = reading.source
        // Score answers "can this be promoted"; progress answers "how far did it
        // get". They are different questions and a failed verifier currently
        // answers both with 0, which hides a 0.9 kill rate behind a flat round.
        const progress = Number.isFinite(Number(measuredMetrics.killRate))
          ? Math.max(0, Math.min(1, Number(measuredMetrics.killRate)))
          : score
        // Price this attempt with the table of the model that actually ran: a
        // relay that charged 9x the default must not be billed at the default,
        // and the record keeps the key so a report can audit the choice.
        const attemptPricing = pricingFor(config.models?.pricing, runRes.model)
        const spend = usageOfSession(runtime.ctx, runRes.sessionId, attemptPricing.table)
        const parsed = parseAttemptReport(runRes.text || '')
        const report = parsed.ok ? parsed.report : null
        // A session that reported tokens already priced them. When it published
        // no usage at all, `tokensOf` still counts the brief and the answer —
        // bill that same fallback, or the record shows tokens with $0.00.
        const billed = hasTokens(spend.usage) ? spend : fallbackSpend(brief, runRes.text, attemptPricing.table)
        // A survivor paid for its screen too. Counting only the full attempt
        // would leave the screening pass invisible in every round that kept a
        // candidate — exactly the rounds halving is supposed to save on, so the
        // round would look cheaper than it was.
        const screenSpent = screening ? Number(screenInfo.get(attemptId)?.costUsd) || 0 : 0
        const screenTokensUsed = screening ? Number(screenInfo.get(attemptId)?.tokens) || 0 : 0
        record = {
          ...record,
          // The tree this attempt was cut against: salvage re-verifies against it.
          base: base ?? null,
          privileges,
          ...(stagePlan
            ? {
                stage: stagePlan.stage,
                // Where the stage came from: a chain node role, the task's own
                // kind, the legacy `stage` field, or the default.
                stageFrom: stagePlan.stageFrom,
                harness: stagePlan.harness,
                armTarget: stagePlan.armTarget,
                modelTarget: stagePlan.model,
                ...(typeof stagePlan.modelGroup === 'string' ? { modelGroup: stagePlan.modelGroup } : {}),
                ...(stagePlan.thinking ? { thinking: stagePlan.thinking, thinkingWhy: stagePlan.thinkingWhy } : {}),
                ...(Array.isArray(stagePlan.roles) ? { planRoles: stagePlan.roles } : {}),
              }
            : {}),
          // Present only when a host other than us ran this attempt: which arm,
          // which provider and model, and -- honestly -- that we could not meter it.
          ...(runRes.armRan ? { armRan: runRes.armRan } : {}),
          ...(dispatcher.armNote ? { armNote: dispatcher.armNote } : {}),
          verifierOk: gateOk,
          exitCode: ver.exitCode,
          verifySignature: verifierSignature(ver),
          lean,
          timedOut: ver.timedOut || runRes.timedOut,
          abandoned: cancelledBySibling ? true : abandoned,
          ...(cancelledBySibling ? { reason: SOLVED_BY_SIBLING } : {}),
          durationMs: Date.now() - startedAt,
          score,
          scoreSource,
          progress,
          promotable: gateOk,
          metrics: measuredMetrics,
          sessionId: runRes.sessionId,
          stopReason: runRes.stopReason,
          diff,
          patch: patch?.path ?? null,
          patchBytes: patch?.bytes ?? 0,
          report,
          reportError: parsed.ok ? null : parsed.error,
          // Which family this attempt belonged to. Without it, induction can
          // only group by the files a worker happened to name, and two
          // campaigns working the same kind of problem never recognise it.
          family: task.family ?? task.id ?? '*',
          taskId: task.id,
          notesShown: notes.length,
          lessons: lessons.map((l) => l.id),
          stdoutTail: (ver.stdout || '').split('\n').slice(-15).join('\n'),
          agentTail: (runRes.text || '').split('\n').slice(-12).join('\n'),
          usage: billed.usage,
          usageEstimated: billed.estimated === true,
          // costUsd is what this candidate cost the round: the full attempt
          // plus, when it survived a screen, that screen. attemptCostUsd keeps
          // the split so a report can still price the expensive half alone.
          costUsd: Math.round((billed.usd + screenSpent) * 1e6) / 1e6,
          ...(screenSpent > 0 ? { attemptCostUsd: billed.usd, screenCostUsd: screenSpent } : {}),
          priceSource: attemptPricing.source,
          priceKey: attemptPricing.source.startsWith('model:') ? attemptPricing.source.slice('model:'.length) : null,
          tokens: tokensOf(billed, brief, runRes.text) + screenTokensUsed,
          textChars: (runRes.text || '').length,
          error: runRes.error,
          failureKind: outcomeKind,
          ...(salvaged ? { salvaged: true } : {}),
          // Did this child ever get to try? The round is scored on attempts that
          // ran, so the answer has to travel with the attempt instead of being
          // re-derived from error text later.
          ...(runRes.infra === true ? { infra: true, infraRetry: runRes.infraRetry === true } : {}),
          model: runRes.model ?? null,
          modelsTried: runRes.modelsTried ?? null,
          modelSwitch: runRes.modelSwitch ?? null,
          retried,
          // The liveness evidence the watchdog had, when it had any. Absent means
          // nothing wrote this attempt off (it finished or failed on its own).
          ...(heartbeat ? { heartbeat } : {}),
        }
        // One-shot success: every sibling still running cannot change the
        // outcome, so stop them through the dispatcher's own abort hook rather
        // than waiting out sessions whose result the gate will never read. The
        // hooks are walked after `solvedBy` is set, so a sibling that starts
        // its session later still sees the win instead of running to the end.
        if (record.verifierOk === true && Number(record.score) === 1) {
          solvedBy = attemptId
          for (const [id, stop] of aborts) {
            if (id === attemptId) continue
            stopForSibling(id, stop)
          }
        }
        try {
          updateLease(view.dir, attemptId, {
            state: abandoned ? 'abandoned' : 'done',
            reason: abandoned,
            endedAt: Date.now(),
          })
          if (abandoned) {
            appendNote(board, {
              attempt: attemptId,
              kind: 'obstacle',
              text: `attempt was written off (${abandoned}) before it finished; treat anything it left as unverified`,
            })
          } else if (!gateOk) {
            const why =
              lean && !lean.ok
                ? `lean gate failed: ${tailOf((lean.violations || []).map((v) => `${v.code}: ${v.detail}`).join('; '), 180)}`
                : `verifier failed: ${tailOf(ver.stderr || ver.stdout, 180)}`
            appendNote(board, { attempt: attemptId, kind: 'obstacle', text: why })
          } else {
            const hint = report?.nextHint || (report?.why ? tailOf(report.why, 180) : '')
            if (hint) appendNote(board, { attempt: attemptId, kind: 'finding', text: hint })
          }
        } catch (err) {
          log(`attempt ${attemptId}: board or lease update failed:`, err?.message ?? err)
        }
      } catch (err) {
        aborts.delete(attemptId)
        // A sibling that was stopped mid-flight may surface as a thrown run;
        // record it the same way as a resolved abort instead of a crash.
        const cancelled = stoppedBySibling.has(attemptId)
        if (cancelled) {
          runtime.append(
            view,
            'node.cancelled',
            { id: `${workerId}:${attemptId}`, node: workerId, round: n, attemptId, reason: SOLVED_BY_SIBLING },
            'system',
          )
        }
        // A sibling hand-off that surfaces as a thrown run is still a hand-off,
        // not a crash: classify it with the same function as the resolved path
        // instead of letting the exception decide the ledger's word.
        const handOff = cancelled ? attemptOutcome({ stopReason: 'aborted', solvedBy, attemptId }) : null
        record = {
          ...record,
          ...(cancelled ? { abandoned: true, reason: SOLVED_BY_SIBLING } : {}),
          durationMs: Date.now() - startedAt,
          failureKind: handOff?.failureKind === SOLVED_BY_SIBLING ? SOLVED_BY_SIBLING : 'crash',
          error: String(err?.message ?? err),
        }
        log(`attempt ${attemptId} failed:`, record.error)
        try {
          updateLease(view.dir, attemptId, { state: 'failed', reason: record.error, endedAt: Date.now() })
        } catch {
          /* best effort */
        }
      }
      return record
    }
    let cursor = 0
    let dispatched = 0
    // "Solved outright" is the round's own criterion, not a metaphor: the
    // verifier passed AND the score is already the maximum. A second candidate
    // cannot beat 1.0, so in cascade mode its run would be bought for nothing.
    const solvedOutright = (rec) => Boolean(rec) && rec.verifierOk === true && Number(rec.score) === 1
    const cascadeSatisfied = () =>
      candidateMode === 'cascade' && [...records.values()].some(solvedOutright)
    const workerCount = Math.min(limit, dispatchPlan.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        for (;;) {
          // The pool is serial in cascade mode, so every record here is final:
          // one perfect candidate ends the round instead of buying a second opinion.
          if (cascadeSatisfied()) return
          // A screened round is serial: once the best-ranked survivor wins, the
          // rest cannot change the gate's answer and are not bought.
          if (screening && solvedBy) return
          const at = cursor
          cursor += 1
          if (at >= dispatchPlan.length) return
          dispatched += 1
          const item = dispatchPlan[at]
          // runCandidate catches its own failures; this guard only protects the
          // pool itself from an unexpected throw in its bookkeeping.
          try {
            records.set(item.attemptId, await runCandidate(item))
          } catch (err) {
            records.set(item.attemptId, {
              id: item.attemptId,
              round: n,
              chainVersion: state.chain.activeVersion,
              branch: `loom/${state.id}/${item.attemptId}`,
              worktree: join(runtime.home, 'worktrees', state.id, item.attemptId),
              verifierOk: false,
              score: 0,
              error: String(err?.message ?? err),
              durationMs: 0,
            })
          }
        }
      }),
    )
    // Planned minus dispatched is the whole saving; parallel never skips.
    skippedCandidates = screening || candidateMode === 'cascade' ? Math.max(0, dispatchPlan.length - dispatched) : 0
    // Emit in plan order, not completion order: the round ledger keeps the
    // same shape it has always had regardless of which candidate finished first.
    for (const { attemptId } of plan) {
      if (!survivors.includes(attemptId)) continue
      const record = records.get(attemptId)
      if (!record) continue
      attempts.push(record)
      // Counted from the record, not from the signal: an attempt that stopped
      // by itself before the abort landed was not aborted, however late it was.
      if (record.reason === SOLVED_BY_SIBLING) abortedCandidates += 1
      runtime.append(view, 'attempt.finished', record, 'system')
      if (record.abandoned) {
        runtime.append(
          view,
          'attempt.abandoned',
          { id: attemptId, round: n, reason: record.reason ?? record.abandoned },
          'system',
        )
      }
    }
    // Every model in the chain burned its budget. No gate can pass on work that
    // never ran, so closing this as `no-gain` would let plateau detection keep
    // paying for the same wall round after round. Exhaustion is an operator
    // problem: name it, ask once, and stop spending on this round.
    if (attempts.length > 0 && attempts.every((a) => a.failureKind === 'exhausted')) {
      const models = [...new Set(attempts.flatMap((a) => a.modelsTried || []))]
      const exhaustedSpend = attempts.reduce((sum, a) => sum + (Number(a.costUsd) || 0), 0)
      if (exhaustedSpend > 0) {
        runtime.append(view, 'budget.spent', { usd: exhaustedSpend, attempts: attempts.length }, 'system')
      }
      runtime.append(
        view,
        'round.finished',
        { n, status: 'exhausted', score: 0, promoted: false, planTimedOut, planUsable, models, ...modeRecord(), ...roundStats(attempts, roundStartedAt, verifierRuns, verifierMs, planMs, pricing.source) },
        'system',
      )
      // A folding runtime already materialized the round above; one that only
      // records events leaves it missing from the caller's view. Project it so
      // both see why the round stopped.
      projectRound(view.state, {
        n,
        taskId: task.id,
        status: 'exhausted',
        score: 0,
        promoted: false,
        attempts,
      })
      raise('exhausted', {
        message: `every model in the chain is out of budget; round ${n} could not run`,
        round: n,
        taskId: task.id,
        models,
        attempts: attempts.map((a) => ({ id: a.id, model: a.model ?? null, modelsTried: a.modelsTried ?? [] })),
      })
      return { status: 'exhausted', round: n, score: 0, promoted: false, taskId: task.id, models }
    }
    // The host re-applied the plugin while the candidates were in flight, which
    // disposed the dispatcher, or the model layer broke mid-turn (two tool-call
    // JSON objects glued together, a context-length 400): every attempt came back
    // without ever reaching its worktree. Nothing was tried, so a score here would
    // be a 0 measured on a patch that never ran, and `no-gain` would turn that
    // non-measurement into standing evidence against the task - in loom-acc3 that
    // produced eleven rounds of false "unsolvable" verdicts from a provider
    // outage. Close the round as interrupted and say it is worth repeating. A
    // round with at least one attempt that actually ran (a diagnosed child death,
    // a verified failure) is never interrupted this way.
    const dispatchedAttempts = attempts.filter((a) => !a.screenedOut)
    if (dispatchedAttempts.length > 0 && dispatchedAttempts.every(lostToInfrastructure)) {
      const lostSpend = attempts.reduce((sum, a) => sum + (Number(a.costUsd) || 0), 0)
      if (lostSpend > 0) {
        runtime.append(view, 'budget.spent', { usd: lostSpend, attempts: attempts.length }, 'system')
      }
      const byDisposal = dispatchedAttempts.every(lostToDisposal)
      runtime.append(
        view,
        'round.finished',
        {
          n,
          status: 'interrupted',
          // The caller must know the round is worth trying again: it measured
          // nothing about the task, and nothing about it may be written off.
          retryable: true,
          // No score at all: 0 is the measurement of a patch that ran and failed.
          score: null,
          promoted: false,
          reason: byDisposal ? 'dispatcher-disposed' : 'infrastructure',
          planTimedOut,
          planUsable,
          ...modeRecord(),
          ...roundStats(attempts, roundStartedAt, verifierRuns, verifierMs, planMs, pricing.source),
        },
        'system',
      )
      // A folding runtime already materialized the round above; a bare embedder
      // only records events. Project it so both see why the round stopped.
      projectRound(view.state, {
        n,
        taskId: task.id,
        status: 'interrupted',
        score: null,
        promoted: false,
        // The streak counter reads this: a round interrupted by a re-apply and one
        // interrupted by a broken provider are different problems.
        reason: byDisposal ? 'dispatcher-disposed' : 'infrastructure',
        attempts,
      })
      log(`round ${n}: every attempt was lost to a plugin re-apply (dispatcher disposed); round interrupted, not scored`)
      // Three outages in a row is a broken machine, not a hard task. Stop spending
      // the operator's budget on it and say the true reason once, so nobody is
      // invited to "adjust the objective" when the fix is to wait or switch models.
      // Count from the log minus this round, plus this one: a folding runtime has
      // already materialized it and a bare embedder has not, and both must agree.
      const priorRounds = (view.state?.rounds || []).filter((r) => r && r.n !== n)
      const streak = byDisposal ? 0 : consecutiveInfraRounds(priorRounds) + 1
      if (streak >= campaignPolicy.infraPauseAfter) {
        runtime.append(
          view,
          'campaign.status',
          { status: 'paused', reason: 'infrastructure', rounds: streak },
          'system',
        )
        raise('infrastructure', {
          message: `${streak} rounds in a row died before any child got to work (the model layer ended the turn with no diagnostic); the loop is paused rather than spending more budget on a broken provider`,
          rounds: streak,
          roundsList: (view.state?.rounds || []).slice(-streak).map((r) => r.n),
          hint: 'rsi_control {action:"resume"} once the provider is healthy, or set models.fallback to another model',
        })
        log(`round ${n}: ${streak} infrastructure rounds in a row; campaign paused`)
        return { status: 'interrupted', round: n, retryable: true, score: null, promoted: false, taskId: task.id, paused: true }
      }
      return { status: 'interrupted', round: n, retryable: true, score: null, promoted: false, taskId: task.id }
    }
    // An operator stop is not a measurement either.
    //
    // `abandoned` is a string exactly when the host aborted the child and no
    // sibling had solved the task: a stall, a pause, a stop. The verifier never
    // ran on that tree (`verified` is `{ skipped: true }` above), so `score: 0`
    // here is not "the patch failed" -- it is "nobody looked". Nine rounds in
    // this repository's ledger are exactly that, every one of them a campaign
    // stopped after its patch had already been landed by hand, and each one is
    // now standing evidence that the task did not improve. Three in a row is
    // what a plateau card reads.
    //
    // Kept narrow on purpose: at least one attempt must have been dispatched,
    // every dispatched attempt must carry an operator stop, and no attempt may
    // have produced a patch. A stopped child that left a patch is salvage
    // business (there is something to re-verify), and a death with a diagnosis
    // is a real failure -- both keep closing as they did.
    const stoppedAttempts = dispatchedAttempts.filter((a) => typeof a.abandoned === 'string')
    const nothingToJudge = attempts.every((a) => (Number(a.patchBytes) || 0) === 0)
    if (
      dispatchedAttempts.length > 0 &&
      stoppedAttempts.length === dispatchedAttempts.length &&
      nothingToJudge
    ) {
      const stoppedSpend = attempts.reduce((sum, a) => sum + (Number(a.costUsd) || 0), 0)
      if (stoppedSpend > 0) {
        runtime.append(view, 'budget.spent', { usd: stoppedSpend, attempts: attempts.length }, 'system')
      }
      runtime.append(
        view,
        'round.finished',
        {
          n,
          status: 'interrupted',
          // Worth repeating: the round measured nothing about the task, and
          // nothing about it may be written off against the task.
          retryable: true,
          // No score at all. Zero is the measurement of a patch that ran.
          score: null,
          promoted: false,
          reason: 'stopped',
          planTimedOut,
          planUsable,
          ...modeRecord(),
          ...roundStats(attempts, roundStartedAt, verifierRuns, verifierMs, planMs, pricing.source),
        },
        'system',
      )
      projectRound(view.state, {
        n,
        taskId: task.id,
        status: 'interrupted',
        score: null,
        promoted: false,
        reason: 'stopped',
        attempts,
      })
      log(`round ${n}: every dispatched attempt was stopped before it produced a patch; round interrupted, not scored`)
      // Return here: the normal path would append a second `round.finished`
      // for the same round, and the second one would carry the zero.
      return { status: 'interrupted', round: n, retryable: true, score: null, promoted: false, taskId: task.id, reason: 'stopped' }
    }

    try {
      pruneNotes(board, { max: 20 })
    } catch {
      /* board pruning is never fatal */
    }

    // Paired evidence: the exposed attempt (which saw lessons) against an
    // unexposed control of the same round. Which attempt is which rotates by
    // round, so `pairedImpacts` finds the control by "saw no lessons" instead of
    // by position. Nothing is learned from a single unevaluated success; the
    // control is what makes the comparison mean something.
    try {
      // An abandoned attempt was stopped, not evaluated: counting its zero
      // against a lesson would read as harm the lesson never caused.
      const impacts = pairedImpacts({ attempts: attempts.filter((a) => !a.abandoned), round: n })
      if (impacts.length) {
        for (const imp of impacts) {
          runtime.append(
            view,
            'lesson.impact',
            {
              id: imp.lessonId,
              delta: imp.delta,
              harm: imp.outcome === 'harm',
              round: n,
              attempt: imp.treatedId,
              control: imp.controlId,
            },
            'system',
          )
        }
        // A trial only concludes if its counter survives the campaign that
        // happened to run it. The counter lives in this ledger, but the lesson
        // lives in the global store; without this write-back the next campaign
        // borrows a fresh `{shown:0}` and starts the same twenty showings over.
        // Merge by max, so two campaigns running in parallel cannot lower it.
        if (runtime.home) {
          try {
            const fresh = new Map((view.state?.lessons ?? []).map((l) => [l.id, l]))
            const stored = new Map(readGlobalLessons(runtime.home).map((l) => [l.id, l]))
            for (const imp of impacts) {
              const rec = fresh.get(imp.lessonId)
              if (!rec?.trials) continue
              const had = stored.get(rec.id)?.trials
              const trials = {
                shown: Math.max(Number(had?.shown) || 0, Number(rec.trials.shown) || 0),
                wins: Math.max(Number(had?.wins) || 0, Number(rec.trials.wins) || 0),
                losses: Math.max(Number(had?.losses) || 0, Number(rec.trials.losses) || 0),
                ties: Math.max(Number(had?.ties) || 0, Number(rec.trials.ties) || 0),
              }
              appendGlobalLesson(runtime.home, { ...rec, trials })
            }
          } catch (err) {
            // A failed write-back must not fail the round that earned it.
            log('lesson trial write-back failed:', err?.message ?? err)
          }
        }
        const next = applyImpacts(state.lessons || [], impacts, { round: n })
        const activeIds = new Set((state.lessons || []).filter((l) => l.status === 'active').map((l) => l.id))
        for (const l of next) {
          if (!activeIds.has(l.id)) continue
          if (shouldQuarantine(l, { minHarm: config.knowledge?.quarantineHarm ?? 2 })) {
            runtime.append(
              view,
              'lesson.quarantined',
              {
                id: l.id,
                reason: `paired evidence: gain ${l.gainSum} over ${l.useCount} use(s), ${l.harmCount} harm(s)`,
              },
              'system',
            )
          }
        }
      }
    } catch (err) {
      log('lesson impact evaluation failed:', err?.message ?? err)
    }

    const ranked = rankAttempts(attempts.map((a) => ({ ...a, score: a.score || 0 })))
    best = ranked.best
    // Close the loop on the read: did the winning attempt's report actually
    // reach for a quoted span (or name its source)? `null` when the report or
    // the findings are missing -- `researchModeFor` defunds reading on `false`,
    // and an absent report is not a measurement of "no".
    research = { ...research, used: reachedFor(research, { report: best?.report, findings: researchFindings }) }
    const score = best?.score ?? 0
    // The round's number came from the winning attempt, so its measurement kind
    // travels with it: a 0.6 kill rate and a binary 1 are both scores but not
    // the same kind of evidence.
    const scoreSource = best?.scoreSource ?? null
    // The round keeps its best progress next to its score: a no-gain round that
    // got to 0.9 is a near miss, and the stall detectors below need to see it.
    const progress = attempts.reduce((max, a) => Math.max(max, Number(a.progress) || 0), 0)
    const roundCost = attempts.reduce((sum, a) => sum + (Number(a.costUsd) || 0), 0)
    if (roundCost > 0) {
      runtime.append(view, 'budget.spent', { usd: roundCost, attempts: attempts.length }, 'system')
    }
    runtime.append(view, 'candidate.proposed', { id: best?.id ?? `r${n}a0`, kind: 'attempt', version: n }, 'system')

    const taskBest = bestPriorScore(state.rounds, task.id, n)
    // The oracle set is derived from the command the task actually accepts on,
    // because the tests/ rule only protects a convention: the graded fixture's
    // instrument is `check.mjs` at the repo root, and a candidate that rewrote it
    // promoted. Resolving against the workspace (not the worktree) is what makes
    // the paths the same vocabulary as the patch's.
    const oracleClosure = oraclePathsFor(acceptanceSpec, { cwd: state.workspace })
    // Enforce the named apparatus plus support modules that live in the harness
    // directories. The full closure is still reported, because editing a module
    // the verifier imports is a real signal even when it is also the code under
    // test (in which case refusing it would refuse the fix).
    const oraclePaths = [...new Set([...oracleNamedPaths(acceptanceSpec, { cwd: state.workspace }), ...oracleEnforcedPaths(oracleClosure)])]
    // oracleClean says the candidate did not *edit* the file its verifier runs.
    // It cannot say the file was there when the base was measured. If the oracle
    // did not exist at base, the base run did not fail because the task was
    // broken -- it failed because the script was missing -- so a red base verdict
    // stops being evidence of work, which is the one claim that actually promotes.
    //
    // Measured on 75 landings (e70): the oracle was in the parent commit every
    // time, by habit, not by check. One `git cat-file -e` per oracle path (the
    // same command the base run names) makes the habit a property.
    // A task may declare the only paths its patch may touch (src/gate/scope.js).
    // Without a declaration the old rule stands: no test edits at all.
    const scope = parseScope(acceptanceSpec?.scope)
    let scopeResult = null
    if (scope) {
      const text = patchText(best?.patch)
      scopeResult = scopeVerdict({
        patchText: text,
        patchUnreadable: Boolean(best?.patch) && text === null,
        filesChanged: best?.diff?.filesChanged ?? null,
        scope,
        // A task asked to change a script it also names in `verify.owns`
        // would otherwise be refused by its own scope: the same work is
        // excused by one declaration and convicted by the other.
        owns: acceptanceSpec?.owns,
      })
    }
    // Measured repetition noise is the error bar, not a tie-breaker: a delta
    // inside it is indistinguishable from running the same tree twice, however
    // it compares to minGain. `policy.noiseSpread` is null unless the config
    // measured its own repeatability (loopPolicy.noiseSpread), so the legacy
    // comparison is untouched by default.
    const incumbentDelta = taskBest === null ? null : score - taskBest
    const noiseBar =
      typeof policy.noiseSpread === 'number' && Number.isFinite(policy.noiseSpread)
        ? policy.noiseSpread
        : null
    const beatsNoise = incumbentDelta === null || noiseBar === null || incumbentDelta >= noiseBar - 1e-9
    // A task may declare the apparatus it owns (`verify.owns`): the paths it was
    // asked to change even though the verifier depends on them. Without a
    // declaration this is byte-for-byte the old refusal; with one, an owned path
    // is judged by the verifier instead of being refused, and the release is
    // recorded so a reader sees the exception rather than guessing it.
    const owns = parseOwns(acceptanceSpec?.owns)
    const oracleDecision = oracleVerdict({
      patchFile: best?.patch,
      oraclePaths,
      filesChanged: best?.diff?.filesChanged ?? null,
      owns,
    })
    const checks = {
      verifierOk: Boolean(best?.verifierOk),
      hasPatch: Boolean(best?.patch) && (best?.patchBytes ?? 0) > 0,
      testsClean: scope
        ? scopeResult.ok
        : !patchTouchesTests(best?.patch) && !(best?.diff?.filesChanged ?? []).some(touchesTests),
      ...(scope
        ? { scope: { editable: scope.editable, checked: scopeResult.checked, violations: scopeResult.violations } }
        : {}),
      oracleClean: oracleDecision.clean,
      // Only when a declaration exists: a task that declared nothing keeps
      // exactly the checks shape it had before. `oracleReleased` names the
      // apparatus paths this patch actually excused (a declared fixture it did
      // not touch is not listed), and `oracleOwnedTouched` names every declared
      // path it did touch, so the release is visible rather than guessed.
      ...(owns.length > 0
        ? { oracleOwns: owns, oracleReleased: oracleDecision.released, oracleOwnedTouched: oracleDecision.ownedTouched }
        : {}),
      beatsIncumbent: taskBest === null || (score - taskBest >= policy.minGain - 1e-9 && beatsNoise),
    }
    // Recorded only when a bar was measured, so a campaign without a
    // repeatability measurement keeps the legacy checks shape.
    if (incumbentDelta !== null && noiseBar !== null) checks.noise = beatsNoise
    // Recorded, never gated on: a line-ending rewrite passes every test and is
    // still unreadable as a diff, which is a review fact, not a verdict.
    if (best?.patch) {
      let patchText = null
      try {
        patchText = readFileSync(best.patch, 'utf8')
      } catch {}
      const churn = lineEndingChurn(patchText)
      if (churn) checks.lineEndingChurn = churn
    }
    // The existence filter in `oracleScripts` is the right answer to "which file
    // does this command run" and the wrong one for "did that file exist when the
    // base was measured": a candidate that creates the instrument makes the first
    // question return nothing at all, so every path rule passes and the base run
    // fails for the trivial reason that the script was missing. The base question
    // therefore uses the *unfiltered* candidates and resolves them against the
    // base commit rather than the worktree.
    const oracleCandidatesAll = oracleCandidates(acceptanceSpec)
    if (Boolean(best?.patch) && typeof best?.base === 'string' && best.base !== '' && oracleCandidatesAll.length > 0) {
      try {
        // The question is about *instruments*: a file the round was told to
        // write is not part of the apparatus, and asking whether it existed at
        // base answers no question a reviewer would ask. Filtering here also
        // keeps `oracleInBase` from reading `null` for every round of a probe
        // whose verifier takes its subject on the command line (`node check.mjs
        // note.md`): the artefact is always absent at base, so an unfiltered
        // count could never be all-present.
        const instruments = oracleCandidatesAll.filter((p) => isInstrumentPath(p))
        const answers = await Promise.all(instruments.map((p) => fileAtCommit(state.workspace, best.base, p)))
        const absent = instruments.filter((_, i) => answers[i] === false)
        const added = new Set(patchPaths(best?.patch) ?? [])
        // A verifier that takes its subject on the command line names both the
        // instrument and the artefact, so "this file did not exist at base" is
        // not by itself a refusal: only a created *instrument* is one. Without
        // this filter every round of a probe whose command is
        // `node check.mjs design-note-0.md` is judged `oracle-absent-at-base`,
        // even though `check.mjs` was there all along and the round only
        // created the file it was told to write.
        const created = createdInstruments(absent.filter((p) => added.has(p)), instruments)
        // `true` only when the whole oracle set was already there; a `null` answer
        // (unreadable base) leaves the check unmeasured rather than guessing.
        // `true` needs a positive answer for every path: a `null` (unreadable
        // base, or a git flag that does not exist) must not read as "present".
        // That is how an exit-129 from a bad flag first looked like a pass.
        const present = instruments.filter((_, i) => answers[i] === true)
        checks.oracleInBase = created.length > 0 ? false : instruments.length > 0 && present.length === instruments.length ? true : null
        if (created.length > 0) checks.oracleCreated = created
      } catch (err) {
        log('oracle-in-base check failed:', err?.message ?? err)
        checks.oracleInBase = null
      }
    }
    // Name the files the command runs whenever they exist, so a refusal can say
    // which one was edited instead of only that the round lost.
    if (oraclePaths.length > 0) checks.oracleFiles = oraclePaths
    if (oracleClosure.length > oraclePaths.length) checks.oracleClosure = oracleClosure
    // A win salvaged from a stopped attempt is still a win, but it is not the
    // same claim as one the child reported: the gate says which it was, so a
    // reader (and the efficiency leg) can tell "the loop solved this" from "the
    // loop ran out of clock on work that was already correct".
    const salvagedCandidates = attempts.filter((a) => a?.salvaged === true).length
    if (salvagedCandidates > 0) checks.salvaged = best?.salvaged === true
    // A verified attempt that changed nothing is not evidence of new work, but it IS
    // evidence the task is satisfied (an earlier landing already covered it). Applying
    // an empty patch fails in git apply, so record it as a no-op landing instead.
    // Decided before the holdout gate: a tree that has not changed since the
    // verifier passed has nothing new for a second opinion to check.
    // "Already satisfied" is a claim about the whole task, so a partial score
    // cannot borrow it: T3 promoted an empty diff that exited 0 while passing
    // half the cases, which recorded a landing for work nobody did.
    checks.noop = checks.verifierOk && !checks.hasPatch && score >= 1 && checks.beatsIncumbent
    // A verdict on a spec that was already green is not evidence of work. The
    // candidate was verified inside a worktree cut from this very tree, so the
    // question "did this command fail before the patch?" is answerable with one
    // run against the base -- and in the ledger it was never asked: 22 of the 103
    // landed rounds carried a passing candidate whose diff was empty.
    //
    // Only asked when there is a patch to justify: a no-op landing is the one case
    // where the empty diff *is* the finding.
    checks.baseFailed = 'skipped'
    checks.baseMetrics = null
    if (checks.hasPatch && checks.verifierOk) {
      try {
        const spec = task.verify?.cmd ?? null
        const baseRes = await baseVerdict({
          dir: view.dir,
          cwd: state.workspace,
          taskId: task.id,
          base: best?.base ?? null,
          command: spec,
          run: () => runVerifier(task.verify, { cwd: state.workspace, timeoutMs: config.verify?.timeoutMs, env: verifierEnv }),
        })
        checks.baseFailed = baseRes.ok === false
        checks.baseMetrics = baseRes.metrics ?? null
      } catch (err) {
        // A base we could not measure is not a base that failed: leave the check
        // as 'skipped' so a broken verifier cannot quietly block every promotion.
        log('baseline check failed:', err?.message ?? err)
      }
    }
    // Holdout tasks are excluded from selection, so passing the visible verifier
    // proves less than it looks: a patch can special-case that task and break the
    // one held back. Run the holdout here, inside the winning candidate's
    // worktree, and let promotion wait for it. No holdout tasks means the check
    // is not applicable, which is recorded as 'skipped' rather than a pass.
    checks.holdout = 'skipped'
    // A failing holdout is the one rejection a worker could not see coming, so
    // keep the task id and the output it produced: the round status alone would
    // say `holdout-failed` without saying which task or what it printed.
    const holdoutFailures = []
    // The gate is paid after the candidates, so time it on its own clock: left
    // inside `durationMs` a round that spent its seconds proving a patch reads
    // as pure candidate work, and the loop looks slower than it is.
    let holdoutMs = 0
    let holdoutRuns = 0
    // What the held-back verifier printed, read with the same universal parser
    // the candidate's own reading goes through. Kept next to the run because the
    // result object does not survive the block.
    let holdoutReading = null
    // One holdout per round, round-robin over stable ids (see `holdoutPick`).
    // Running the whole pool every round turns the holdout into a second spec
    // the loop can quietly learn: today's promotion was gated on exactly the
    // tests it was measured against, round after round. The pick is a function
    // of the sorted pool and the round number, not of declaration order or of
    // how many prior rounds this projection happens to hold: reordering the
    // holdouts cannot silently change which partition a given round tests.
    const heldOut = holdoutTasks(state)
    const holdout = holdoutPick(heldOut.map((t) => String(t.id)), n)
    const holdoutTask = holdout ? heldOut.find((t) => String(t.id) === holdout.id) ?? null : null
    // A candidate that verified with no captured diff but reports changed files
    // is a capture problem, not a completed no-op: the bytes it meant to change
    // are unproven, so the holdout still applies. Only a candidate that reports
    // no work at all has nothing left for a second opinion to check.
    //
    // "Reports no work" has to be a statement the worker actually made. A missing
    // or unparsable report is silence, not a claim that nothing moved: 403 of the
    // 883 attempts in this ledger carry a report that failed validation, 188 of
    // those with zero bytes changed, and reading silence as innocence would let a
    // worker that never answers skip the only independent check on its patch. So
    // the gate is skipped only when the report is both valid and explicitly empty.
    const statedNoWork = Boolean(best?.report) && Array.isArray(best.report.changed) && best.report.changed.length === 0
    const skipHoldout = checks.noop && statedNoWork
    // `round.finished` names the task that actually ran: the status alone would
    // say `holdout-failed` without saying which pool entry caught the patch.
    // A skipped no-op names nothing because nothing ran.
    const holdoutId = skipHoldout ? null : holdout?.id ?? null
    // A holdout that runs the same command this tree has already passed is not
    // a second opinion: it cannot fail while the work verdict stands, so paying
    // for it buys a second identical answer and calls it independent evidence.
    // Measured over 210 rounds, 17 campaigns registered exactly this - a
    // `suite` holdout whose command is the work verifier's own tail - and the
    // gate fired once. Name the situation instead of re-running the command.
    const sameCommandHoldout = Boolean(
      acceptanceSpec &&
        holdoutTask &&
        normalizeCommand(holdoutTask.verify?.cmd) !== '' &&
        normalizeCommand(holdoutTask.verify?.cmd) === normalizeCommand(acceptanceSpec.cmd),
    )
    if (sameCommandHoldout && !skipHoldout) {
      checks.holdout = 'skipped-same-command'
    } else if (skipHoldout) {
      // The candidate verified without moving the tree, so the holdout would run
      // the same command against the same bytes the verifier just approved: a
      // second identical verdict at full gate cost. Say it was unnecessary
      // instead of paying for it; the no-op still lands through the normal path.
      // With no holdout task at all there was nothing to skip: keep 'skipped'.
      checks.holdout = holdoutTask ? 'skipped-noop' : 'skipped'
    } else if (holdoutTask) {
      const holdoutStartedAt = Date.now()
      checks.holdout = true
      if (!best?.worktree || best.screenedOut) {
        checks.holdout = false
        holdoutFailures.push({
          task: holdoutId,
          detail: 'the winning candidate had no worktree in which to run the holdout',
        })
      } else {
        // Write the choice down before the verifier runs: this is the event the
        // folded state needs to answer which partition a past round tested and
        // from which pool. Emitted only when the gate actually runs, so the
        // recorded `covered` set is what ran, not what was merely selected.
        runtime.append(
          view,
          'holdout.selected',
          { round: n, id: holdoutId, pool: holdout.pool, poolSha: holdoutPoolSha(holdout.pool) },
          'system',
        )
        let result
        // Counted before the attempt so a verifier that throws is still a run.
        holdoutRuns += 1
        try {
          result = await runVerifier(holdoutTask.verify, { cwd: best.worktree, timeoutMs: config.verify?.timeoutMs, env: verifierEnv })
        } catch (err) {
          result = { ok: false, stderr: String(err?.message ?? err) }
        }
        // Read the instrument before deciding pass/fail: a verifier can print a
        // rate and still exit non-zero, and the rate is still a measurement.
        holdoutReading = verifyMetrics({ stdout: result?.stdout ?? '', status: result?.exitCode }).metrics?.killRate ?? null
        if (result.ok !== true) {
          checks.holdout = false
          const output = String(result.stderr || result.stdout || '')
          holdoutFailures.push({ task: holdoutId, detail: output.slice(-400) })
          log(`holdout task ${holdoutId} failed in ${best.worktree}: ${output.slice(-400)}`)
        }
      }
      holdoutMs = Math.max(0, Date.now() - holdoutStartedAt)
    }
    // The held-back task is a second *reading*, not a checkbox. One exit code
    // cannot tell a candidate that just cleared the bar from one that only
    // cleared it on the visible task, and it certainly cannot say by how much.
    // When the held-back verifier prints the same instrument the candidate used,
    // record the number; when it fails, the number is 0 because it *was*
    // measured; when there is no pool, it is null with a reason, because
    // inventing a zero would be the lie this field is already full of (95 of 138
    // campaigns here have no pool at all).
    const candidateReading = Number.isFinite(Number(best?.metrics?.killRate))
      ? Number(best.metrics.killRate)
      : Number.isFinite(Number(score))
        ? Number(score)
        : null
    let holdoutScore = null
    let holdoutReason = null
    if (checks.holdout === 'skipped' || checks.holdout === 'skipped-noop' || checks.holdout === 'skipped-same-command') {
      holdoutReason = checks.holdout === 'skipped' ? 'no holdout pool to read from' : `${checks.holdout}: the held-back reading was not taken`
    } else if (!holdoutTask) {
      holdoutReason = 'no holdout pool to read from'
    } else if (checks.holdout === false) {
      holdoutScore = 0
      holdoutReason = 'the held-back verifier failed, which is a measured zero'
    } else if (holdoutReading !== null && holdoutReading !== undefined) {
      holdoutScore = Number(holdoutReading)
      holdoutReason = 'the held-back verifier printed the same instrument the candidate used'
    } else {
      // A pass with no metric is still a pass, but a pass and a number are
      // different units, so this can never become a gain.
      holdoutScore = 1
      holdoutReason = 'the held-back verifier passed without printing a metric'
    }
    // A gain needs both sides read on the same instrument. A pass (1) against a
    // kill rate (0.7) is not a comparison, and saying it is would turn a
    // different unit into a direction.
    const holdoutComparable = Number.isFinite(candidateReading) && Number.isFinite(holdoutScore) && !(holdoutScore === 1 && holdoutReading == null)
    if (holdoutComparable) checks.holdoutGain = holdoutScore > candidateReading
    else checks.holdoutGain = null
    // A patch that did not have to fix anything did not earn the verdict. The
    // no-op branch is the opposite claim (the tree already satisfied the task, and
    // the empty diff is the evidence), so it is left alone.
    //
    // For a graded task the exit code never moves -- it prints QUALITY=<n> and
    // exits 0 in every state by design -- so "did the base pass?" answers no and
    // the metric is the only evidence left. earnedByDifferential is the one place
    // that decides between the two readings; keeping the choice in a pure
    // function is what lets the four historical decisions be replayed.
    // A red base measured on a tree that did not contain the oracle script is a
    // red about the missing script, not about the task: `red-to-green` would be
    // true for a candidate that merely wrote the file the command runs. This is a
    // refusal, not a downgrade -- routing it through `earnedByDifferential` as
    // 'skipped' would read as "unmeasured" and *pass*, which is the opposite.
    const metricReading = () => earnedByDifferential({
      baseFailed: false,
      baseMetrics: checks.baseMetrics,
      candidateMetrics: best?.metrics ?? null,
      minGain: policy.minGain,
    })
    const takeMetric = (verdict, unmeasuredReason) => {
      checks.earnedReason = verdict.reason === 'base-already-green' ? unmeasuredReason : verdict.reason
      if (verdict.metric) checks.earnedMetric = { name: verdict.metric, from: verdict.from, to: verdict.to }
      checks.earnedByMetric = verdict.reason === 'metric-improved'
      earned = verdict.earned
    }
    // A task that declares a metric is graded by that number, so the number has
    // to move -- a red base is not evidence that it did. On 2026-11-13 a graded
    // round promoted through red-to-green with `baseMetrics: {}`: the base had
    // failed because the instrument refused to measure a dirty module, and the
    // metric was never shown to move at all. The exit-code reading is right for
    // patch-shaped tasks and blind to graded ones, in both directions.
    const graded = Boolean(acceptanceSpec?.metrics && Object.keys(acceptanceSpec.metrics).length > 0)
    let earned
    if (checks.oracleInBase === false) {
      checks.earnedReason = 'oracle-absent-at-base'
      earned = false
    } else if (graded) {
      // The base has to have produced a number for the same metric the candidate
      // reports. Without one there is nothing to compare, and "the command went
      // green" is a fact about the command, not about the graded quantity.
      const baseReadable = (() => {
        const b = checks.baseMetrics
        const c = best?.metrics
        if (!b || !c || typeof b !== 'object' || typeof c !== 'object') return false
        return Object.keys(c).some((k) => b[k] !== null && b[k] !== undefined && Number.isFinite(Number(b[k])))
      })()
      if (!baseReadable) {
        checks.earnedReason = 'graded-metric-unmeasured'
        checks.earnedByMetric = false
        earned = false
      } else {
        takeMetric(metricReading(), 'graded-metric-unmeasured')
      }
    } else if (checks.baseFailed !== false) {
      checks.earnedReason = checks.baseFailed === true ? 'red-to-green' : 'base-unmeasured'
      earned = true
    } else {
      takeMetric(metricReading(), 'base-already-green')
    }
    // Two implementations of the same rule drift, and the one you measure is
    // the looser one. `decidePromotion` is the documented version; the block
    // above is the one that actually decides. Run the documented one here and
    // record what it would have said, without letting it decide yet: the two
    // disagree mainly on `minTasks` (the documented rule wants six tasks, this
    // round evaluated one), and 230 of the ledger's 248 promotions came from
    // campaigns with fewer than six tasks. Merging the paths blind would stop
    // most of them, so the difference is written down first and read second.
    const shadow = decidePromotion({
      candidate: { score, source: scoreSource, metrics: best?.metrics ?? null },
      incumbent: taskBest === null ? null : { score: taskBest, source: scoreSource },
      config: {
        minTasks: config.chain?.minTasks ?? DEFAULT_CONFIG.chain.minTasks,
        minGain: policy.minGain,
        holdoutSlack: policy.holdoutSlack,
        noiseSpread: policy.noiseSpread,
      },
      evidence: { complete: true, tasks: 1, noiseSpread: policy.noiseSpread },
      policy: { noiseSpread: policy.noiseSpread },
    })
    // The promotion rule in force is still the incumbent comparison above; the
    // paired e-process runs beside it and writes down what it would have said.
    // Switching the rule and the record in one commit would leave nobody able
    // to say which of the two changed an outcome, so the shadow comes first.
    // Two sources of pairs, answering two questions. Across rounds: "did this
    // task get better than it ever was" — almost always empty here, because the
    // selector walks the evalset rather than re-running a task (226 of 251
    // task-runs were evaluated exactly once). Against the base: "is this better
    // than the tree it replaces, on the same task and the same verifier" — the
    // base is measured before any candidate exists, so this pair can go either
    // way. Pairing the round's winner against its losers would not: the winner
    // is the highest score, so every such pair is a win by construction.
    // Both sides must be the *same reading*, or the pair compares a kill rate
    // against a composite score and the winner is decided by which number the
    // two sides happened to use. A task whose verifier prints no KILLRATE has
    // no pair, which is honest: one observation is not a discordant pair.
    //
    // `pairAgainstBase` separates the three reasons a round ends with no pair:
    // a formed pair (with its direction), both sides measured and equal inside
    // the declared noise (a deliberate tie), or no pair possible because one
    // side was silent (named). The last two both used to land in the ledger as
    // "no discordant pairs", so 470 of 483 rounds read as ties when they were
    // one measurement against one silence.
    const basePair = pairAgainstBase({
      candidate: best?.metrics?.killRate ?? null,
      base: checks.baseMetrics?.killRate ?? null,
      epsilon: policy.noiseSpread ?? 0,
    })
    const basePairs = basePair.pair === 1 || basePair.pair === 0 ? [basePair.pair] : []
    const discordant = [...pairedHistory(view.state?.rounds, task.id), ...basePairs]
    const sequential = commitDecision({
      discordant,
      alpha: config.gate?.alpha ?? DEFAULT_CONFIG.gate.alpha,
      lambda: config.gate?.efoldLambda ?? DEFAULT_CONFIG.gate.efoldLambda,
      // What this round's own reading contributed. The across-round pairs in
      // `pairedHistory` are not this round's, so the count is `basePairs.length`
      // and the reason is the base pair's own verdict.
      pairReason: basePair.reason,
    })
    // Everything the promotion needs *except* the comparison it is about to
    // make. Kept separate because the two rules disagree on exactly one term --
    // `beatsIncumbent` -- and a rule that also dropped the verifier or the
    // oracle checks would be a different gate wearing this one's name.
    const earnedAll =
      checks.verifierOk &&
      checks.testsClean &&
      checks.oracleClean &&
      earned &&
      (checks.hasPatch || checks.noop)
    const basePass = earnedAll && checks.beatsIncumbent
    // The sequential rule may decide, but only when the install asked for it.
    // Off is the shipped state: the e-process has never driven a promotion, so
    // letting it decide by default would change what the loop can do without
    // anyone measuring that change. On, `commit` and `reject` outrank the
    // noise-bar comparison; `defer` has not decided anything, so the old
    // comparison keeps the floor. A failed holdout is a veto under both rules.
    const sequentialDecides = config.gate?.sequentialDecides === true
    const bySequential = sequentialDecides && sequential.decision !== 'defer'
    // The rule's answer *before* the holdout, so the veto and the "why was it
    // rejected" status stay one decision rather than two paraphrases of it.
    const passed = bySequential ? sequential.decision === 'commit' && earnedAll : basePass
    const promote = passed && checks.holdout !== false
    // The ledger asked what came of the read, and the answer only exists after
    // the gate has spoken: this block sat next to the `used` write-back first,
    // where `promote` is not yet declared, and the resulting ReferenceError was
    // caught silently -- so live rounds spent a read and never recorded its
    // outcome. Written as its own event because the spend came first: an
    // outcome that overwrote the count would let a question look unread
    // precisely when its read bore fruit.
    if (researchQuestionId) {
      try {
        recordQuestionRead(runtime.home, {
          id: researchQuestionId,
          campaign: state.id,
          round: n,
          used: research.used,
          promoted: promote === true,
          outcome: true,
        })
        runtime.append(view, 'question.read', {
          id: researchQuestionId,
          question: research.question ?? null,
          campaign: state.id,
          round: n,
          read: research.read ?? 0,
          used: research.used ?? null,
          promoted: promote === true,
          outcome: true,
        }, 'system')
      } catch (err) {
        log('recording the read outcome failed:', err?.message ?? err)
      }
    }
    const rejectedByHoldout = passed && checks.holdout === false
    runtime.append(
      view,
      'gate.evaluated',
      {
        candidateId: best?.id ?? `r${n}a0`,
        round: n,
        promoted: promote,
        score,
        incumbentScore: taskBest,
        checks,
        // The held-back reading, as a number when it was taken. `null` with a
        // reason is the honest answer for the campaigns that have no pool, and
        // `checks.holdoutGain` is only a boolean when both sides were read on
        // the same instrument.
        holdoutScore,
        holdoutReason,
        candidateScore: candidateReading,
        // How many pairs this round contributed, and why. Zero with a reason
        // is a measurement ("the base side was never read"), not a tie: the
        // `sequential.pairs` total also folds in the across-round pairs, so the
        // per-round contribution needs its own field to be readable.
        pairsThisRound: basePairs.length,
        pairReason: basePair.reason,
        pair: basePair,
        decision: sequential.decision,
        eValue: sequential.eValue,
        firstCrossing: sequential.firstCrossing,
        alpha: sequential.alpha,
        lambda: sequential.lambda,
        sequential,
        // Named only when the flag is on: with it off the event is the one the
        // ledger already holds, and adding a field there would move every
        // recorded shape for a rule that did not decide anything.
        ...(sequentialDecides ? { decidedBy: bySequential ? 'sequential' : 'noise-bar' } : {}),
        shadow: { promote: shadow.promote, reason: shadow.reason },
      },
      'system',
    )

    if (promote) {
      runtime.append(
        view,
        'artifact.promoted',
        { kind: 'attempt', round: n, attemptId: best.id, score, patch: best.patch, branch: best.branch, ...(checks.noop ? { noop: true } : {}) },
        'system',
      )
      // Only verified work becomes knowledge, and only the mechanism (`why`),
      // never the plan or the excuse.
      //
      // A no-op landing is a landing, not a finding: the tree already satisfied
      // the verifier, so there is no work whose mechanism could be learned.
      // Accepting one anyway is how 19 "there was nothing to do" claims reached
      // the tree and started being injected into the next worker's brief as if
      // they were research.
      try {
        const derived = checks.noop ? null : deriveLesson({ attempt: best, task, round: n })
        if (derived && !(state.lessons || []).some((l) => l.id === derived.id)) {
          runtime.append(view, 'lesson.added', { lesson: derived }, 'system')
          // The same claim is worth the same to the next campaign, which will
          // not see this ledger. The write is best-effort: a read-only home
          // costs the current campaign nothing.
          if (runtime.home) appendGlobalLesson(runtime.home, derived)
        }
        // A second verified promotion on the same subject is what turns a
        // fact into a procedure. Induction runs on the campaign's own history
        // and refuses anything already in either library, so re-running a round
        // cannot duplicate a procedure.
        try {
          const history = (state.rounds || []).flatMap((r) => (Array.isArray(r.attempts) ? r.attempts : []))
          const existing = (state.lessons || []).concat(runtime.home ? readGlobalLessons(runtime.home) : [])
          for (const proc of induceProcedures(history.concat(attempts), { existing, round: n })) {
            runtime.append(view, 'lesson.added', { lesson: proc }, 'system')
            if (runtime.home) appendGlobalLesson(runtime.home, proc)
          }
        } catch (err) {
          log('procedure induction failed:', err?.message ?? err)
        }
      } catch (err) {
        log('lesson derivation failed:', err?.message ?? err)
      }
      // A chain's human node decides whether a person must look. `when: always`
      // outranks autopilot; `when: never` lets an unattended campaign stay
      // unattended; anything else keeps the existing autopilot rule.
      const human = humanGate(chain)
      const autoByConfig = config.loopPolicy.autoApply || state.autopilot?.enabled === true
      const auto = human?.when === 'always' ? false : human?.when === 'never' ? true : autoByConfig
      if (auto && checks.noop) {
        // Nothing to apply: the tree already satisfies the verifier. Marking the round
        // landed is what stops the selector spending more rounds on this task.
        runtime.append(view, 'autopilot.applied', { round: n, patch: null, guard: null, noop: true, committed: false, at: Date.now() }, 'system')
      } else if (auto) {
        const applied = await applyPatch({ repo: workspace, patchFile: best.patch })
        if (!applied.ok) {
          raise('anomaly', {
            message: `promotion could not be applied to the workspace: ${applied.reason}`,
            detail: applied.detail,
            patch: best.patch,
          })
        } else {
          const guard = state.autopilot?.guard && state.autopilot.enabled ? state.autopilot.guard : null
          // The accepted verify command already carried this exact command, so
          // the verdict that promoted the patch is also the guard's verdict.
          const reusedGuard = Boolean(guard && acceptance.spec && guardIsPartOf(acceptance.spec.cmd, guard))
          const checked = guard && !reusedGuard
            ? await runVerifier({ cmd: guard }, { cwd: workspace, env: verifierEnv }).catch((err) => ({ ok: false, stderr: String(err?.message ?? err) }))
            : { ok: true }
          if (!checked.ok) {
            await rollbackWorkspace(workspace)
            raise('anomaly', {
              message: `autopilot applied round ${n} and then the guard failed; the workspace was rolled back`,
              guard,
              detail: failureDigest(checked.stderr || checked.stdout || ''),
              patch: best.patch,
            })
          } else {
            // Commit the promotion immediately: the next round branches off HEAD,
            // and leaving it dirty is what makes the following apply conflict.
            const landed = await commitWorkspace(workspace, `loom ${state.id} round ${n}: promote ${best.id} (score ${score})`, { paths: best.diff?.filesChanged })
            // A commit that failed has to say why here. `{commit:null,
            // committed:false}` is unreadable on its own: it is what three
            // fin-strategy campaigns recorded for a missing git identity, and the
            // only trace left was a withdrawal on the next boot.
            runtime.append(view, 'autopilot.applied', { round: n, patch: best.patch, guard: reusedGuard ? 'reused-verifier' : guard, commit: landed.sha, committed: landed.committed === true, ...(landed.committed === false && landed.clean === true && applied.reason !== 'empty-patch' ? { note: 'the applied patch was already in HEAD when the commit ran: a concurrent commit absorbed it, so this promotion has no commit of its own' } : {}), ...(landed.ok === false ? { detail: String(landed.detail ?? 'commit failed').slice(0, 600) } : {}), at: Date.now() }, 'system')
          }
        }
      } else {
        // A chain with a human node has asked a person to review this change.
        // The workspace stays untouched until that person decides: staging the
        // diff there would leave the tree dirty, and anything dirty is fair game
        // for the night committer — which would land an unreviewed patch. The
        // reviewer gets the patch file and reads it with `git apply --stat`.
        raise('gate', {
          message: human?.prompt || `round ${n} produced a passing patch (score ${score}); review and apply`,
          prompt: human?.prompt ?? null,
          node: human?.id ?? null,
          patch: best.patch,
          attempt: best.id,
          score,
          review: `git -C ${workspace} apply --stat ${best.patch}`,
          // The four things a reviewer needs, built from what this round already
          // measured. A card without them is a rubber stamp with a button.
          evidence: cardEvidence({ task, attempt: best, score, checks, policyMinGain: policy.minGain }),
        })
      }
    }

    // `promoted` is what plateau detection reads: status can be 'promoted'
    // for a patch that still needed a human, but only a gate promotion is
    // progress. Recording it explicitly keeps the rounds array self-describing.
    const finished = runtime.append(
      view,
      'round.finished',
      {
        n,
        status: promote ? 'promoted' : rejectedByHoldout ? 'holdout-failed' : 'no-gain',
        score,
        scoreSource,
        progress,
        ...(best ? { shape: shapeOf(best) } : {}),
        chainVersion: state.chain.activeVersion,
        promoted: promote === true,
        // A landing on a tree that already satisfied the task is a real
        // landing and not a real change. `artifact.promoted` has said so
        // since the no-op path existed; the round never did, so 26 of the
        // 267 promotions in this ledger read as ordinary work.
        noop: checks.noop === true,
        // Was there anything left to win? A round whose incumbent already sits at
        // the ceiling cannot show whether reading helped, and the read/do trial was
        // counting those rounds as losses for whichever arm happened to arrive late.
        beatsIncumbent: checks.beatsIncumbent === true,
        // Which candidate won, as an id rather than a boolean: the fidelity
        // check compares that id against what the cheap stage kept, and "we
        // promoted something" cannot be compared with anything.
        ...(promote && best?.id ? { promotedId: best.id } : {}),
        // The screening record. Empty arrays on a round that did not screen, so
        // a reader can tell "screened nothing" from "did not say".
        screened: screenedIds,
        kept: keptIds,
        halving: schedule,
        fidelity,
        planTimedOut,
        planUsable,
        ...modeRecord(),
        ...(holdoutId ? { holdoutId } : {}),
        ...(checks.holdout === 'skipped-noop' ? { holdout: 'skipped-noop' } : {}),
        holdoutScore,
        holdoutReason,
        salvagedCandidates,
        ...roundStats(attempts, roundStartedAt, verifierRuns, verifierMs, planMs, pricing.source, holdoutMs, holdoutRuns),
      },
      'system',
    )

    // A runtime that only records events (a bare embedder) leaves `state.rounds`
    // empty, which would make every round compute n = 1 and the ledger read like
    // one round repeated. Project the round on the normal path too — a folding
    // append makes this a merge-by-n no-op.
    projectRound(view.state, {
      n,
      taskId: task.id,
      status: promote ? 'promoted' : rejectedByHoldout ? 'holdout-failed' : 'no-gain',
      score,
      scoreSource,
      progress,
      ...(best ? { shape: shapeOf(best) } : {}),
      chainVersion: state.chain.activeVersion,
      promoted: promote === true,
      noop: checks.noop === true,
      attempts,
    })

    // The preflight refuses a round whose *projection* crosses the cap; it
    // cannot stop the round that actually crosses, because the price is known
    // only after the work is bought. Name the crossing here, and stop now: the
    // next tick would notice, but the ledger would not say the cap was already
    // overrun in this round.
    const crossed = overshootOf(view.state.rounds, view.state.budget?.usd)
    if (crossed) {
      runtime.append(view, 'budget.overshot', { ...crossed, round: n }, 'system')
      runtime.append(view, 'campaign.status', { status: 'converged', reason: 'cost budget overshot' }, 'system')
    }

    // If a chain was adopted on a forecast, this is the first round that can
    // test it: compare the task's score to the best it had before adoption and
    // write down whether the prediction materialised. One measurement closes
    // the pending forecast; a round before adoption never counts.
    const pendingForecast = view.state.chain?.pending ?? null
    if (pendingForecast) {
      const measured = measurePrediction({
        pending: pendingForecast,
        round: { n, taskId: task.id, chainVersion: state.chain.activeVersion, score, promoted: promote === true },
      })
      if (measured) {
        runtime.append(view, 'chain.measured', measured, 'system')
        // A forecast is only useful if it is graded. Keep the pair next to the
        // decisions this campaign already carries, so calibration is a query
        // over the campaign's own record rather than a memory of one session.
        try {
          appendDecision(runtime.home ? join(runtime.home, 'decisions.json') : null, {
            kind: 'prediction',
            decision: `v${measured.version}-r${measured.round}`,
            evidence: {
              predicted: Number(measured.predicted?.point) || 0,
              realized: Number(measured.realized) || 0,
              verdict: measured.verdict,
            },
          })
        } catch (err) {
          log('prediction ledger append failed:', err?.message ?? err)
        }
        // A forecast that missed AND lost ground is the one case where the loop
        // should propose undoing its own last adoption: the new chain is not
        // merely unproven, it is worse than what it replaced.
        const revertOn = config.checkpoint?.chainRevert !== false
        const alreadyAsked = (view.state.checkpoints || []).some(
          (c) => c?.kind === 'chain-revert' && Number(c?.payload?.chainVersion) === Number(pendingForecast.fromVersion),
        )
        if (
          revertOn &&
          measured.verdict === 'missed' &&
          Number(measured.realized) <= 0 &&
          pendingForecast.fromVersion != null &&
          !alreadyAsked
        ) {
          raise('chain-revert', {
            message: `chain v${measured.version} missed its forecast and lost ${Math.abs(Number(measured.realized)).toFixed(2)} against the best before it; propose going back to v${pendingForecast.fromVersion}`,
            chainVersion: pendingForecast.fromVersion,
            measurement: measured,
            prediction: pendingForecast.prediction,
            fromVersion: pendingForecast.fromVersion,
          })
        }
      }
    }

    // A forecast that was refused still owns a number. The chain in force did
    // not change, so this round's score against the pre-decline baseline is the
    // counterfactual: `missed` means refusing it kept the money, `met` means the
    // person left the predicted gain on the table. Grading it is not second-
    // guessing the decision; it is the only way a forecast ever earns trust.
    const declinedForecast = view.state.chain?.declined ?? null
    if (declinedForecast) {
      const counterfactual = measureDeclined({
        declined: declinedForecast,
        round: { n, taskId: task.id, chainVersion: state.chain.activeVersion, score },
      })
      if (counterfactual) runtime.append(view, 'chain.measured', counterfactual, 'system')
    }

    // The reflection half of the ReAct step: the round knows what it asked and
    // whether it won, and a question that has now been read several times without
    // ever being followed by a promotion is one this loop cannot act on. Parking
    // says exactly that -- a statement about the reader, not about the question --
    // and keeps it on the books. Closing would assert an answer nobody produced.
    try {
      const stillOpen = researchQuestions(runtime.home).filter((q) => q.status === 'open')
      // Read the round from what `append` just folded, not from `view.state`: a
      // runtime whose fold is partial never materializes the field, and then the
      // reflection sees rounds that read nothing and parks nothing forever.
      const reflection = reflectOnQuestions({
        rounds: (finished && Array.isArray(finished.rounds) ? finished.rounds : view.state.rounds),
        openQuestions: stillOpen,
        maxAsks: Number(config.research?.maxQuestionAsks) || 3,
        // Named so the ledger's own count for this campaign can be subtracted:
        // it already recorded our reads, and counting them twice would park a
        // question on half the evidence the bar asks for.
        campaign: state.id,
      })
      for (const item of reflection.park) {
        if (!item.id) continue
        parkQuestion(runtime.home, { id: item.id, reason: item.reason })
        runtime.append(view, 'question.parked', { id: item.id, question: item.question, asked: item.asked, reason: item.reason, round: n }, 'system')
      }
    } catch (err) {
      log('question reflection failed:', err?.message ?? err)
    }

    // A patch a person refused at the gate also owns a counterfactual. The
    // card showed a score; this round on the same task is what happened
    // without the patch. `missed` means the refusal kept the task where it
    // was, `met` means the person left a measured gain on the table. Either
    // way the ledger stops being able to say only "fewer promotions".
    const declinedGate = (view.state.gate?.declined ?? []).find(
      (d) => d && d.measured !== true && d.taskId != null && String(d.taskId) === String(task.id),
    )
    if (declinedGate) {
      const counterfactual = measureDeclinedGate({
        declined: declinedGate,
        round: { n, taskId: task.id, score },
      })
      if (counterfactual) runtime.append(view, 'gate.declined.measured', counterfactual, 'system')
    }

    // Three rounds in a row whose patches changed while the verifier said exactly
    // the same thing is the signature of an unreachable gate, not of a hard task:
    // the agent keeps producing diffs and the gate never learns anything. Ask a
    // human once and keep the campaign running — this is a report, not a stop.
    const stuckOn = !Array.isArray(config.checkpoint?.on) || config.checkpoint.on.includes('stuck')
    const stuck = stuckOn ? repeatedStuckSignature(view.state?.rounds, task.id) : null
    if (stuck && !stuckAlreadyRaised(view.state, task.id, stuck.signature)) {
      raise('stuck', {
        message: `task ${task.id} produced a patch in each of its last ${stuck.rounds.length} rounds and the verifier failed identically every time; the gate looks unreachable`,
        taskId: task.id,
        signature: stuck.signature,
        rounds: stuck.rounds,
      })
      // Remember it on the round as well: a non-folding runtime never materializes
      // `state.checkpoints`, and the next identical round must stay quiet too.
      const current = (view.state?.rounds || []).find((r) => Number(r?.n) === Number(n))
      if (current) current.stuckSignature = stuck.signature
    }

    // A holdout rejection is the most valuable failure of a round: the patch
    // passed everything the worker could see and broke the task it could not.
    // Written only as a round status it vanishes, so surface it on the same
    // channel a human watches — naming the task and quoting what it printed —
    // while the promotion path stays untouched (nothing was applied above).
    const holdoutOn = !Array.isArray(config.checkpoint?.on) || config.checkpoint.on.includes('holdout')
    if (rejectedByHoldout && holdoutOn) {
      const first = holdoutFailures[0] || { task: null, detail: '' }
      raise('holdout', {
        message: `round ${n} was rejected by holdout task ${first.task ?? '(unknown)'}; nothing was applied`,
        task: first.task,
        detail: first.detail,
        failures: holdoutFailures,
        round: n,
        score,
      })
    }

    // Ask the plateau predicate AFTER the round is recorded, and ask through the
    // same checkpoint channel a human watches. `oncePlateau` looks at any plateau
    // checkpoint, not just open ones, so a fourth flat round stays quiet.
    const plateauOn = !Array.isArray(config.checkpoint?.on) || config.checkpoint.on.includes('plateau')
    if (plateauOn && oncePlateau(finished, { window: config.checkpoint?.window ?? 3 })) {
      // A plateau is the loop's own stall signal, so the loop answers it with a
      // hypothesis rather than only a complaint. The proposals are inert until
      // a person adopts one; what this block adds is the *evidence* the person
      // needs to decide: the campaign's record, a forecast with a stated basis,
      // the risk, and the exact diff — all on the checkpoint card.
      const window = config.checkpoint?.window ?? 3
      const maxMutations = Number(config.chain?.maxMutations) || 3
      const versions = finished.chain?.versions ?? state.chain.versions
      const nextVersion = versions.reduce((max, v) => Math.max(max, Number(v.version) || 0), 0) + 1
      const activeVersion = state.chain.activeVersion
      const baseSpec = versions.find((v) => v.version === activeVersion)?.spec ?? chain
      const rounds = (finished.rounds || []).map((r) => ({ ...r, attempts: r.attempts || [] }))
      const tasks = view.state.evalset?.tasks ?? state.evalset?.tasks ?? []
      const scopeEditable = tasks.some((t) => (t?.verify?.scope?.editable || []).length > 0)
      const decided = readDecisions(runtime.home ? join(runtime.home, 'decisions.json') : null)
      // The proposal record so far, so a menu that has become one idea repeated
      // is marked `collapsed` instead of being offered again as if it were new.
      // Built from what the loop itself appended, not from the decision ledger:
      // a collapse is precisely the case where nothing got decided.
      const proposedSoFar = (versions || []).map((v) => v?.kind).filter((k) => typeof k === 'string')
      const proposed = proposeMutations(baseSpec, {
        fromVersion: nextVersion,
        max: maxMutations,
        decided,
        scopeEditable,
        rounds,
        history: proposedSoFar,
      })
      // Where this version lands in the archive, computed from behaviour rather
      // than from the diff: `spec-diff` says which field moved, which cannot
      // tell two versions apart that both edit a prompt and both score the same.
      const activeDescriptor = descriptorOf({ chainVersion: activeVersion, rounds })
      const card = buildProposalCard({
        active: { version: activeVersion, spec: baseSpec },
        // Every proposal is filed in the cell the version it departs from
        // occupies, so the archive records behaviour and not just edits.
        proposals: proposed.map((p) => ({ ...p, descriptor: activeDescriptor })),
        rounds,
        config,
        measurements: state.chain.measurements ?? finished.chain?.measurements ?? [],
      })
      // Why this card exists is part of the card. Three flat rounds are not the
      // same stall when each one got to 90% (a gate/knob problem) as when each
      // one was a dead end (an objective problem).
      const windowRounds = rounds.slice(-window)
      const windowProgress = windowRounds.reduce((max, r) => Math.max(max, Number(r.progress) || 0), 0)
      const windowSpend = windowRounds.reduce((sum, r) => sum + (Number(r.costUsd) || 0), 0)
      const trigger = stallTrigger({ progress: windowProgress, spendUsd: windowSpend, burnUsd: config.checkpoint?.burnUsd })
      // Offer what is fresh first: `proposals[0]` is the one the card recommends,
      // and that is the version the plateau checkpoint names.
      const ordered = card.items.slice().sort((a, b) => (a.status === 'fresh' ? 0 : 1) - (b.status === 'fresh' ? 0 : 1))
      const recommended = ordered.find((i) => i.status === 'fresh') ?? ordered[0] ?? null
      for (const item of ordered) {
        runtime.append(
          view,
          'chain.proposed',
          {
            version: item.version,
            spec: item.spec,
            // Which kind this proposal is, so the next card can see that the
            // last six were the same one instead of counting them from scratch.
            kind: item.kind,
            prediction: item.prediction,
            // Filed by the cell the *current* version occupies, so the archive
            // records where a proposal came from rather than only what it edits.
            descriptor: activeDescriptor,
            diff: item.diff,
            evidence: item.evidence,
          },
          'system',
        )
      }
      raise('plateau', {
        message:
          `the last ${window} rounds promoted nothing; the loop is not making progress` +
          (recommended ? ` — it proposes v${recommended.version} (${recommended.kind})` : ''),
        window,
        trigger,
        progress: windowProgress,
        spendUsd: Math.round(windowSpend * 1e6) / 1e6,
        rounds: (finished.rounds || []).slice(-window).map((r) => r.n),
        chainVersion: recommended?.version ?? null,
        prediction: recommended?.prediction ?? null,
        risk: recommended?.risk ?? null,
        diff: recommended?.diff ?? [],
        proposals: ordered.map((i) => ({
          version: i.version,
          kind: i.kind,
          rationale: i.rationale,
          status: i.status,
          note: i.note,
          prediction: i.prediction,
          risk: i.risk,
          diff: i.diff,
          descriptor: i.descriptor,
        })),
        card: renderCard(card),
      })
    }
  } catch (err) {
    runtime.append(
      view,
      'round.finished',
      { n, status: 'error', score: null, error: String(err?.message ?? err), promoted: false, planTimedOut, planUsable, ...modeRecord(), ...roundStats(attempts, roundStartedAt, verifierRuns, verifierMs, planMs, pricing.source) },
      'system',
    )
    raise('anomaly', { message: 'round crashed', detail: String(err?.stack ?? err) })
    log('round crashed:', err?.stack ?? err)
  } finally {
    if (!config.loopPolicy.keepWorktrees) {
      for (const a of attempts) {
        await removeWorktree({ repo: workspace, dir: a.worktree }).catch(() => {})
      }
    }
  }
}

const TEST_PATH_RE = /^tests(?:[/\\]|$)/

function normalizeRepoPath(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
}

function touchesTests(p) {
  return TEST_PATH_RE.test(normalizeRepoPath(p))
}

/**
 * A patch that edits the tests can make any verifier pass, so promotion must
 * refuse it. `diffStat` only sees paths git already tracks, and only when it is
 * asked after `makePatch` staged intent-to-add entries; the patch file itself
 * is the authoritative change set (it also covers new and deleted test files).
 * Only `diff --git` section headers are parsed: content lines can begin with
 * `+++`/`---` too, so those prefixes are not reliable path markers.
 */
/**
 * The patch's text, or null when it cannot be read. Callers must treat null as
 * "not inspected" rather than as "no changes"; an unreadable patch is refused.
 * @param {string|null|undefined} patchPath
 * @returns {string|null}
 */
function patchText(patchPath) {
  if (!patchPath) return null
  try {
    return readFileSync(patchPath, 'utf8')
  } catch {
    return null
  }
}

function patchTouchesTests(patchPath) {
  if (!patchPath) return false
  let text
  try {
    text = readFileSync(patchPath, 'utf8')
  } catch {
    // An unreadable patch cannot be shown to leave the verifier alone. Fail
    // closed: refusing a genuine patch wastes one round, while promoting a
    // change set nobody could inspect defeats the point of the gate.
    return true
  }
  for (const line of text.split('\n')) {
    if (!line.startsWith('diff --git ')) continue
    const rest = line.slice('diff --git '.length)
    const quoted = [...rest.matchAll(/"([ab])\/((?:\\.|[^"\\])*)"/g)].map((m) => m[2])
    const paths = quoted.length ? quoted : (rest.match(/^a\/(.+?) b\/(.+)$/) || []).slice(1)
    if (paths.some(touchesTests)) return true
  }
  return false
}

/**
 * Pick the holdout partition a round tests.
 *
 * The choice is a pure function of the stable ids in the pool and the round
 * number: sort first, so declaration order cannot change the answer, then rotate
 * with the round. `(round - 1) % size` means round 1 tests the first sorted id
 * and the pool wraps (round `size + 1` is the first again). An empty or missing
 * pool is a measured "no holdout", not an exception and not a pick.
 *
 * @param {Array<string|number|{id: unknown}>|null|undefined} pool
 * @param {number} round
 * @returns {{id: string, index: number, poolSize: number, pool: string[]}|null}
 */
export function holdoutPick(pool, round) {
  const ids = Array.isArray(pool)
    ? [
        ...new Set(
          pool
            .map((entry) => (entry && typeof entry === 'object' ? entry.id : entry))
            .filter((id) => id !== null && id !== undefined && String(id) !== '')
            .map(String),
        ),
      ].sort()
    : []
  if (ids.length === 0) return null
  const r = Number(round)
  const n = Number.isFinite(r) ? Math.max(1, Math.floor(r)) : 1
  const index = (n - 1) % ids.length
  return { id: ids[index], index, poolSize: ids.length, pool: ids }
}

/**
 * A short identity for a holdout pool, so a ledger written under one pool and
 * replayed under another cannot look unchanged. Sorted ids mean declaration
 * order does not move the hash either.
 */
function holdoutPoolSha(ids) {
  return createHash('sha1').update(ids.join('\n')).digest('hex').slice(0, 12)
}

/**
 * Resolve the campaign's holdout ids to the tasks that actually define a
 * verifier. Holdouts are ids into the same task list (an object entry is
 * tolerated for forward compatibility), and a task without `verify.cmd` cannot
 * prove anything, so it is skipped rather than silently counted as a pass.
 */
function holdoutTasks(state) {
  const all = Array.isArray(state.evalset?.tasks) ? state.evalset.tasks : []
  const holdout = Array.isArray(state.evalset?.holdout) ? state.evalset.holdout : []
  // A campaign may register its whole-suite verifier once as `evalset.suite` and
  // name it in the holdout list ("suite = test-all") instead of duplicating it
  // into the task list. It is a fallback only: an id present in `tasks` wins.
  const suite = state.evalset?.suite
  const suiteId = suite?.id != null ? String(suite.id) : 'suite'
  const out = []
  const seen = new Set()
  for (const entry of holdout) {
    const id = typeof entry === 'string' ? entry : entry?.id != null ? String(entry.id) : null
    if (!id || seen.has(id)) continue
    const task =
      all.find((t) => t && String(t.id) === id) ||
      (typeof entry === 'object' && entry?.verify?.cmd ? entry : null) ||
      (id === suiteId && suite?.verify?.cmd ? suite : null)
    if (!task?.verify?.cmd) continue
    seen.add(id)
    out.push(task)
  }
  return out
}

/**
 * A short, stable fingerprint of what the verifier said.
 *
 * The gate is "unreachable" when the code keeps changing and the verdict does
 * not. Only the outcome contract is hashed — exit code plus the tail of stderr —
 * so timings, durations and other per-run noise cannot masquerade as progress.
 */
function verifierSignature(ver) {
  if (!ver) return null
  const exit = ver.exitCode === null || ver.exitCode === undefined ? 'none' : String(ver.exitCode)
  const stderr = String(ver.stderr || '').replace(/\r\n/g, '\n').trim()
  const tail = stderr.split('\n').slice(-20).join('\n')
  return createHash('sha1').update(`${exit}\n${tail}`).digest('hex').slice(0, 12)
}

/**
 * The one signature shared by a round's patched-but-failing attempts, or null.
 *
 * A round with no patch is not evidence of a trap (the agent may have done
 * nothing), and a round whose attempts failed in different ways is work in
 * progress: both are deliberately not a stuck candidate.
 */
function stuckSignature(round) {
  const attempts = Array.isArray(round?.attempts) ? round.attempts : []
  const signatures = new Set()
  let patchedFailure = false
  for (const a of attempts) {
    if (!a || a.screenedOut || a.abandoned) continue
    if (a.verifierOk === true) continue
    if (!(Number(a.patchBytes) > 0)) continue
    if (typeof a.verifySignature !== 'string' || !a.verifySignature) continue
    patchedFailure = true
    signatures.add(a.verifySignature)
  }
  return patchedFailure && signatures.size === 1 ? [...signatures][0] : null
}

/**
 * Detect the same failure repeated across the last `window` rounds of a task.
 *
 * "Consecutive" is counted over the task's own appearances: a campaign rotates
 * over several tasks, so two rounds on this task are consecutive even when
 * other tasks ran in between. Any round in the window that does not carry the
 * same signature breaks the streak.
 *
 * @returns {{signature: string, rounds: number[]} | null}
 */
function repeatedStuckSignature(rounds, taskId, window = 3) {
  const onTask = (Array.isArray(rounds) ? rounds : []).filter((r) => r && r.taskId === taskId)
  if (onTask.length < window) return null
  const tail = onTask.slice(-window)
  const signatures = tail.map((r) => stuckSignature(r))
  if (signatures.some((s) => !s)) return null
  if (new Set(signatures).size !== 1) return null
  return {
    signature: signatures[0],
    rounds: tail.map((r) => Number(r.n)).filter((n) => Number.isFinite(n)),
  }
}

/**
 * True while an unanswered checkpoint already says exactly this. Setup problems
 * are standing conditions: one problem is one question, however many ticks it
 * survives.
 */
function setupAlreadyRaised(state, message) {
  const checkpoints = Array.isArray(state?.checkpoints) ? state.checkpoints : []
  return checkpoints.some(
    (c) => c && c.kind === 'setup' && c.status === 'open' && c.payload?.message === message,
  )
}

/** True when this task + signature has already been reported to a human. */
function stuckAlreadyRaised(state, taskId, signature) {
  const checkpoints = Array.isArray(state?.checkpoints) ? state.checkpoints : []
  if (
    checkpoints.some(
      (c) => c && c.kind === 'stuck' && c.payload?.taskId === taskId && c.payload?.signature === signature,
    )
  ) {
    return true
  }
  const rounds = Array.isArray(state?.rounds) ? state.rounds : []
  return rounds.some((r) => r && r.taskId === taskId && r.stuckSignature === signature)
}

/**
 * Make a round visible in the caller's materialized state.
 *
 * `runtime.append` folds the ledger in production, but not every runtime does
 * (a bare embedder may only record events). Merge by round number and attempt
 * id rather than pushing blindly, so running this after a folding append is a
 * no-op instead of a duplicate.
 */
function projectRound(state, round) {
  if (!state || !Array.isArray(state.rounds)) return
  let r = state.rounds.find((x) => Number(x?.n) === Number(round.n))
  if (!r) {
    r = {
      n: round.n,
      at: Date.now(),
      attempts: [],
      status: round.status,
      score: round.score ?? null,
      taskId: round.taskId ?? null,
    }
    state.rounds.push(r)
  }
  Object.assign(r, {
    status: round.status,
    score: round.score ?? r.score ?? null,
    ...(round.scoreSource != null ? { scoreSource: round.scoreSource } : {}),
    ...(round.progress != null ? { progress: round.progress } : {}),
    ...(round.chainVersion != null ? { chainVersion: round.chainVersion } : {}),
    promoted: round.promoted === true,
    // Empty landings are the difference between "267 promotions" and "241
    // promotions and 26 rounds that confirmed the tree was already right".
    ...(round.noop !== undefined ? { noop: round.noop === true } : {}),
    ...(round.beatsIncumbent !== undefined ? { beatsIncumbent: round.beatsIncumbent === true } : {}),
    endedAt: Date.now(),
    ...(round.holdoutId != null ? { holdoutId: round.holdoutId } : {}),
    // The held-back reading travels with the projected round: a reader asking
    // "did the promotion survive the second task" should not have to replay the
    // gate to find out what that task printed.
    ...(round.holdoutScore !== undefined ? { holdoutScore: round.holdoutScore } : {}),
    ...(round.holdoutReason != null ? { holdoutReason: round.holdoutReason } : {}),
    // The screening record travels with the projected round because the fidelity
    // check reads it back next round: a record that only exists on the event
    // would make every campaign look like it had never screened.
    ...(Array.isArray(round.screened) ? { screened: round.screened } : {}),
    ...(Array.isArray(round.kept) ? { kept: round.kept } : {}),
    ...(round.promotedId ? { promotedId: round.promotedId } : {}),
    ...(round.halving ? { halving: round.halving } : {}),
    ...(round.fidelity ? { fidelity: round.fidelity } : {}),
    // The leg's record travels with the round for the same reason the screening
    // record does: `researchModeFor` decides whether to buy another read from
    // `used`, and `legBudget` counts rounds that bought one. A record that only
    // exists on the event makes both read a round that never read -- which turns
    // the leg off for a reason that is not true.
    ...(round.research ? { research: round.research } : {}),
    // Same reason as `research`: the arm has to survive the projection or the
    // comparison runs over rounds that were never assigned to an arm.
    ...(round.researchTrial ? { researchTrial: round.researchTrial } : {}),
  })
  if (!Array.isArray(r.attempts)) r.attempts = []
  const seen = new Set(r.attempts.map((a) => a?.id))
  for (const a of round.attempts || []) {
    if (!seen.has(a.id)) r.attempts.push(a)
  }
}

/**
 * Which round does an approved checkpoint belong to?
 *
 * A human approving a promotion must tell the reducer that the round landed, and
 * the reducer finds the round by `n`. The anomaly checkpoint raised when a patch
 * cannot be applied carries only the artifact path - the round number lives in
 * the gate that chose the candidate - so reading `payload.round` alone writes
 * `round: null`, the round never turns `landed`, and the selector keeps offering
 * the task it already solved. Resolve it from the state instead: the round the
 * gate marked as promoted, matched by artifact path when it is present.
 *
 * @param {{rounds?: Array<any>}} state
 * @param {{patch?: string, round?: number|string, attempt?: string, attemptId?: string}} payload
 * @returns {{round: number|null, attemptId: string|null}}
 */
export function landingTarget(state, payload = {}) {
  const rounds = Array.isArray(state?.rounds) ? state.rounds : []
  const attemptId = payload.attempt ?? payload.attemptId ?? null
  const explicit = Number(payload.round)
  if (Number.isFinite(explicit)) {
    const known = rounds.find((r) => Number(r?.n) === explicit)
    return { round: explicit, attemptId: attemptId ?? known?.promotedAttemptId ?? null }
  }
  const patch = typeof payload.patch === 'string' ? payload.patch : null
  // An attempt id carries the round it ran in (`r2a1` is round 2, attempt a1).
  // That is the cheapest and most reliable source when a human names the attempt.
  const fromId = /^r(\d+)a/.exec(String(attemptId ?? ''))
  if (fromId) {
    const n = Number(fromId[1])
    const known = rounds.find((r) => Number(r?.n) === n)
    return { round: n, attemptId: attemptId ?? known?.promotedAttemptId ?? null }
  }
  if (patch) {
    // The artifact path names the attempt; the gate named the round.
    for (let i = rounds.length - 1; i >= 0; i -= 1) {
      const r = rounds[i]
      const chosen = r?.promotedAttemptId ?? null
      if (chosen && patch.includes(`${chosen}.patch`)) return { round: Number(r.n), attemptId: chosen }
      const hit = (Array.isArray(r?.attempts) ? r.attempts : []).find((a) => a && a.patch && String(a.patch) === patch)
      if (hit) return { round: Number(r.n), attemptId: hit.id ?? chosen }
    }
  }
  // Fall back to the most recent round the gate promoted but that never landed.
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    const r = rounds[i]
    if (r?.promotedAttemptId && r.landed !== true) return { round: Number(r.n), attemptId: r.promotedAttemptId }
  }
  return { round: null, attemptId }
}

export function raiseCheckpoint(runtime, view, kind, payload) {
  const id = nextCheckpointId()
  runtime.append(view, 'checkpoint.raised', { id, kind, payload }, 'system')
  return id
}
