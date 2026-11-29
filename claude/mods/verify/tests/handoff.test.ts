import { expect, test } from 'claude-code/testing'

import { HANDOFF, LESSON, handoffBlock, judgePrompt, parseVerdict } from '../hooks/handoff.ts'

test('handoff trigger fires on "try it now" style replies, not on plans or questions', async () => {
  expect(HANDOFF.test('The fixed binary is installed. Now type /mcp, pick openbase, then Reconnect.')).toBe(true)
  expect(HANDOFF.test('Then reconnect and try it: open news.ycombinator.com.')).toBe(true)
  expect(HANDOFF.test('OpenBase is ready to test from your laptop.')).toBe(true)
  expect(HANDOFF.test('It is ready for use from your laptop.')).toBe(true)
  expect(HANDOFF.test('The bug is fixed and the server is running.')).toBe(true)
  expect(HANDOFF.test('You can now run openbase connect claude-code.')).toBe(true)
  expect(HANDOFF.test('Which of these two layouts do you want?')).toBe(false)
  expect(HANDOFF.test('Plan: read the logs, then reproduce the crash.')).toBe(false)
})

test('only a clear UNVERIFIED blocks', async () => {
  expect(parseVerdict('UNVERIFIED: never created a browser session from the laptop')).toEqual({ kind: 'unverified', missing: 'never created a browser session from the laptop' })
  expect(parseVerdict('  unverified - the install step')).toEqual({ kind: 'unverified', missing: 'the install step' })
  expect(parseVerdict('UNVERIFIED')).toEqual({ kind: 'unverified', missing: 'the path the person will take' })
  expect(parseVerdict('VERIFIED - the session read the page')).toEqual({ kind: 'verified' })
  expect(parseVerdict('NA')).toEqual({ kind: 'na' })
  expect(parseVerdict('')).toEqual({ kind: 'na' })
  expect(parseVerdict('I think it is probably fine')).toEqual({ kind: 'na' })
})

test('the judge gets the rule and the reply as data, clipped', async () => {
  const p = judgePrompt('x'.repeat(9000))
  expect(p.includes('<final_reply>')).toBe(true)
  expect(p.includes('Proxy checks do not count')).toBe(true)
  expect(p.length < 9000).toBe(true)
  expect(LESSON.includes('not verified:')).toBe(true)
  expect(handoffBlock('the browser step').includes('Missing: the browser step')).toBe(true)
})
