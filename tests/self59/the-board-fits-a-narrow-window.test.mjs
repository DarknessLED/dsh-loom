// The board page is what a person sees on a phone or in a narrow window. A
// screenshot at 420px showed the role table running off the right edge: the
// page had a fixed width and no place for the table to scroll. This spec pins
// the three things that keep text inside the window -- a viewport declaration,
// a scroll container around the wide table, and a narrow-window rule that
// drops the page padding -- so the fix cannot be reverted by a prettier layout.

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { renderBoard } = await import('../../src/panel/board.js');

const state = {
  rsi: { enabled: true, by: 'human:panel', reason: null },
  dispatch: { enabled: false, stages: ['triage', 'spec', 'implement', 'verify', 'review'] },
  auto: {
    difficulty: 'medium',
    harnesses: ['dsh', 'codex'],
    allHarnesses: ['dsh', 'cc', 'codex', 'agy', 'grok'],
    models: { premium: 'auto/deepseek-v4.1-flash', balanced: 'group/smart-split', free: 'group/free-group' },
    modelPlan: 'premium',
    roles: [
      { role: 'implement', harness: 'codex', group: 'premium', model: 'auto/deepseek-v4.1-flash', measuredArm: 'codex', why: 'fewest edit attempts (12 against 13-24)' },
    ],
  },
  campaigns: [],
  knowledge: { lessons: 0 },
};

const page = renderBoard(state);

test('the page declares the viewport it is written for', () => {
  assert.match(page, /<meta\s+name="viewport"/i, 'without a viewport declaration a phone lays the page out at 980px');
  assert.match(page, /width=device-width/i);
});

test('the wide table may scroll inside its own box instead of being cut', () => {
  // The role table has five columns; on a narrow screen it must slide, not be
  // clipped. A wrapper with overflow-x does that without shrinking the text.
  assert.match(page, /class="scroll"/, 'the table needs a scrolling wrapper');
  assert.match(page, /\.scroll\s*\{[^}]*overflow-x\s*:\s*auto/, 'and that wrapper must scroll horizontally');
});

test('a narrow window drops the page padding and lets text wrap', () => {
  assert.match(page, /@media\s*\(max-width\s*:\s*640px\)/, 'the page needs one narrow-window rule');
  const narrow = page.slice(page.indexOf('@media'));
  assert.match(narrow, /padding\s*:\s*[0-9]+px\s+[0-9]+px|padding-left|padding-right/, 'the rule should shrink the page padding');
  assert.match(page, /overflow-wrap\s*:\s*anywhere/, 'long slugs and reasons must be able to break inside a cell');
});
