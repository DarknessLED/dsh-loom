// The board page is the surface that does not depend on the browser half.
//
// The composer switches and the sidebar icon live in the client bundle, and on
// this host that bundle never enters the boot graph, so the page has to exist
// somewhere the host itself can render. These assertions are about what a
// reader needs on it: both switches, every role with the harness that will run
// and the one the bench measured, the groups that are allowed, and a POST path
// that refuses to pretend it is a read.
//
//   node tests/self59/the-board-page-is-served-by-the-host.test.mjs
import assert from 'node:assert/strict'

import { ok, done } from '../chaos/fixture.mjs'
import { BOARD_PATH, boardRoute, escapeHtml, groupChips, harnessChips, renderBoard, roleRows } from '../../src/panel/board.js'

const state = {
  rsi: { enabled: true, at: '2026-11-30T00:00:00.000Z', by: 'human:panel' },
  auto: {
    enabled: true,
    at: '2026-11-30T00:00:00.000Z',
    by: 'human:panel',
    difficultyRule: 'declared difficulty wins; otherwise eight or more open tasks is hard, two or more is medium, one is easy',
    harnesses: ['dsh', 'codex'],
    allHarnesses: ['dsh', 'cc', 'codex', 'agy', 'grok'],
    models: { premium: 'auto/deepseek-v4.1-flash', balanced: 'group/smart-split', free: 'group/free-group' },
    roles: [
      {
        role: 'implement',
        harness: 'codex',
        arm: 'codex',
        measuredArm: 'codex',
        model: 'auto/deepseek-v4.1-flash',
        group: 'premium',
        why: 'fewest edit attempts',
      },
      {
        role: 'verify',
        harness: 'dsh',
        arm: 'dsh',
        measuredArm: 'codex',
        harnessWanted: 'codex',
        harnessNote: 'codex is not allowed on this install, so dsh runs it',
        model: 'group/free-group',
        group: 'free',
        why: 'fastest of what still ships',
      },
    ],
  },
  campaigns: [{ id: 'c1', spendUsd: 0.5 }],
}

// 1. The page is served where a person can find it, and it says which switches
//    it carries: a reader should not have to guess whether the RSI loop is on.
{
  const route = boardRoute({ runtime: { listCampaigns: () => [], get: () => null, settingsState: () => ({}) }, config: {} })
  assert.equal(route.path, BOARD_PATH)
  assert.equal(route.kind, 'prefix', 'a prefix keeps sub-paths answerable while the page owns its own name')
  const page = renderBoard(state)
  assert.match(page, /<title>dsh-loom · Auto<\/title>/)
  assert.equal((page.match(/role="switch"/g) ?? []).length, 2, 'both switches are on the page')
  assert.match(page, /aria-checked="true"/, 'and the state is machine-readable, not only coloured')
  ok('the board route exists and carries both switches')
}

// 2. Every role is a row with three answers: what will run, what the bench
//    preferred, and why. A row that lost its fallback reason would read as a
//    choice rather than a fallback.
{
  const rows = roleRows(state.auto)
  assert.equal((rows.match(/<tr>/g) ?? []).length, 2, 'one row per role, and no header row')
  assert.match(rows, /<b>implement<\/b>/)
  assert.match(rows, /<code>codex<\/code>/)
  assert.match(rows, /fewest edit attempts/)
  assert.match(rows, /not allowed/, 'the fallback note is printed with the row')
  assert.match(rows, /测量最优 codex/, 'the measured arm is printed next to the one that runs')
  ok('a role row prints the harness, the measured arm and the reason')
}

// 3. The chips are the control surface: a harness chip is on or off, and `dsh`
//    is locked because a loop with no harness of its own cannot run at all.
{
  const chips = harnessChips(state.auto)
  assert.match(chips, /data-arm="codex"/, 'each chip names its arm')
  assert.match(chips, /on/, 'allowed harnesses are visibly on')
  assert.match(chips, /disabled/, 'dsh cannot be turned off')
  assert.doesNotMatch(chips, /gcli/, 'Gemini CLI is retired, so the page must not offer it as a choice')
  const groups = groupChips(state.auto)
  assert.match(groups, /data-group="premium"/)
  assert.match(groups, /data-group="balanced"/)
  assert.match(groups, /data-group="free"/)
  assert.match(groups, /group\/free-group/, 'each group chip prints the model it routes to')
  ok('harness chips are toggles, and the groups are the ones the gateway offers')
}

// 4. The route refuses to be a writer. POST lives on `/dsh-loom/state`; a page
//    that answered POST would be a second settings path with none of the audit.
{
  const route = boardRoute({ runtime: { listCampaigns: () => [], get: () => null, settingsState: () => ({}) }, config: {} })
  const res = await route.handler({ method: 'POST', url: BOARD_PATH })
  assert.equal(res.status, 405)
  assert.equal(res.headers.allow, 'GET')
  const get = await route.handler({ method: 'GET', url: BOARD_PATH })
  assert.equal(get.status, 200)
  assert.match(get.headers['content-type'], /text\/html/)

  // The host waits for the route to *write* the response; a handler that only
  // returns a decision leaves the socket open and the page looks like a dead
  // port. This is the assertion that would have caught that.
  const written = []
  const fake = { writeHead: (status, headers) => written.push({ status, headers }), end: (body) => written.push({ body }) }
  const decided = await route.handler({ method: 'GET', url: BOARD_PATH }, fake)
  assert.equal(written[0]?.status, 200)
  assert.match(String(written[0]?.headers?.['content-type']), /text\/html/)
  assert.ok(String(written[1]?.body).includes('role="switch"'), 'and it writes the page, not just the status')
  assert.equal(decided.status, 200, 'the decision is still returned for the spec')
  ok('the page answers GET, refuses POST, and writes what it decided')
}

// 5. Everything interpolated is escaped: a campaign id or a reason is data from
//    a ledger, and a page that renders it raw is one injected string away from
//    running script in the settings surface.
{
  const hostile = { ...state, auto: { ...state.auto, roles: [{ ...state.auto.roles[0], why: '<script>x</script>' }] } }
  const page = renderBoard(hostile)
  assert.match(page, /&lt;script&gt;/)
  assert.doesNotMatch(page, /<script>x<\/script>/)
  assert.equal(escapeHtml('a&b'), 'a&amp;b')
  ok('values from the ledger are escaped before they reach the page')
}

done()
