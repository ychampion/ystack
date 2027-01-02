import { expect, test } from 'claude-code/testing'

import { agentBody, footer, kindOf, missing } from '../hooks/lint.ts'

test('agent kinds', async () => {
  expect(kindOf('opus-medium')).toBe('builder')
  expect(kindOf('haiku-max')).toBe('locator')
  expect(kindOf('pr-review-toolkit:code-reviewer')).toBe('reviewer')
  expect(kindOf('pr-review-toolkit:silent-failure-hunter')).toBe('reviewer')
  expect(kindOf('fork')).toBe('skip')
  expect(kindOf('claude-security:scan-researcher')).toBe('skip')
})

test('only the missing parts are added', async () => {
  const full =
    'Build X. Verify with bun test. Write the full log to a file and return its path. Stop after 2 fix cycles. End with Assumptions I made.'
  expect(missing(full, 'builder', false)).toEqual([])
  expect(missing('Build X.', 'builder', true).map(r => r.id)).toEqual(['output', 'assumptions', 'verify', 'loop-cap', 'inbox'])
  expect(missing('Find foo.ts', 'locator', true).map(r => r.id)).toEqual(['output'])
  expect(missing('Review the diff', 'reviewer', true).map(r => r.id)).toEqual(['output', 'assumptions'])
  expect(footer(missing('x', 'locator', false))).toContain('where the brief above differs, it wins')
})

test('a part that keeps failing is set aside; it does not end the brief', async () => {
  const cap = (brief: string) => missing(brief, 'builder', false).find(r => r.id === 'loop-cap')?.text
  expect(cap('Fix the cart, then write the docs.')).toContain('set that part aside instead of looping and finish the rest')
  expect(cap('Fix the cart, then write the docs.')).not.toContain('stop')
  // A brief that says itself when to stop is left as it is.
  expect(cap('Migrate the table. Stop and report when a row does not fit.')).toBeUndefined()
})

test("what the agent's own file says is not repeated in the brief", async () => {
  const text = '---\nname: opus-medium\ndescription: builds and verification\n---\n\nVerify with a real check. Put long output (logs, listings) in a file. End with "Assumptions I made".'
  expect(missing('Build X.', 'builder', false, agentBody(text)).map(r => r.id)).toEqual(['loop-cap'])
  // "verification" in the description only says when to use the agent, so it does not count
  const bare = '---\nname: x\ndescription: builds and verification\n---\nBuild things.'
  expect(missing('Build X.', 'builder', false, agentBody(bare)).map(r => r.id)).toContain('verify')
})
