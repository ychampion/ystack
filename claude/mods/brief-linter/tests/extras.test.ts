import { expect, test } from 'claude-code/testing'

import { accessLacked, accessQuestion, lacksTarget } from '../hooks/extras.ts'

const STEPS = 'Clean up the settings page.\n1. Move the form into its own component.\n2. Replace the inline styles.\n3. Update the imports.'

test('steps without a result lack a target; a check, a number or a done line is one', async () => {
  expect(lacksTarget(STEPS, 'builder')).toBe(true)
  for (const extra of ['Done when the page loads in under 1 s.', 'All tests pass.', 'The bundle is < 200 kB.', 'Return the list of files.']) expect([extra, lacksTarget(`${STEPS}\n${extra}`, 'builder')]).toEqual([extra, false])
  expect(lacksTarget('Fix the login bug.', 'builder')).toBe(false) // one step
  expect(lacksTarget('Read these pages and answer:\n1. Which fields?\n2. Which models?\n3. Update dates?', 'builder')).toBe(false)
  expect(lacksTarget(STEPS, 'reviewer')).toBe(false)
})

test('the access line is read from a report, and "none" is not a gap', async () => {
  expect(accessLacked('Built it.\n\n**Access I lacked:** the staging database; I could not run the migration.\n\nAssumptions I made: none')).toBe('the staging database; I could not run the migration.')
  expect(accessLacked('Access I lacked:\n- the npm token\n- the build box')).toBe('the npm token; the build box')
  for (const r of ['Access I lacked: none', 'Access I lacked: nothing.', 'All done.', 'I explained the line "Access I lacked" in the docs.']) expect([r, accessLacked(r)]).toEqual([r, undefined])
  expect(accessQuestion('the npm token', 'Publish').context.length).toBeGreaterThan(40)
})

type Seen = { briefs: string[]; inbox: { question?: string }[] }
function world(on: Parameters<Parameters<typeof test>[1] & object>[1], tools: string[]): Seen {
  const seen: Seen = { briefs: [], inbox: [] }
  on('tool.list' as never, (() => ({ value: tools.map(name => ({ name })) })) as never)
  on('session.root' as never, (() => ({ value: '/work' })) as never)
  on('fs.exists' as never, (() => ({ value: false })) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('agent.spawn' as never, ((_: unknown, e: { prompt: string }) => (seen.briefs.push(e.prompt), { model: 'opus', agentId: 'a1' })) as never)
  on('tool.call', (_, e) => (seen.inbox.push(e as never), { result: 'Recorded', text: 'Recorded' }) as never)
  on('classic.SubagentStop', () => ({}))
  return seen
}
const FULL = 'Build X. Verify with bun test. Write the full log to a file and return its path. Stop after 2 fix cycles. End with Assumptions I made. Use the decision-inbox.'
type Engine = Parameters<Parameters<typeof test>[1] & object>[0]
const spawn = ($: Engine, prompt: string) => $.agent.spawn({ prompt, subagentType: 'opus-medium', description: 'Build X' } as never)
const report = ($: Engine, text: string) => $.classic.SubagentStop({ agent_id: 'a1', stop_hook_active: false, last_assistant_message: text } as never)

test('gaps go to the inbox, once each', { options: { accessGap: true, target: true } }, async ($, on) => {
  const seen = world(on, ['mcp__decision-inbox__ask'])
  await spawn($, FULL)
  expect(seen.briefs[0]).toContain('Access I lacked')
  await report($, 'Done.\nAccess I lacked: the staging database.')
  await report($, 'Done.\nAccess I lacked: the staging database.')
  expect(seen.inbox).toHaveLength(1)
  expect(seen.inbox[0]?.question).toContain('staging database')
})

test('off by default: a complete brief is untouched and no report is read', async ($, on) => {
  const seen = world(on, ['mcp__decision-inbox__ask'])
  await spawn($, FULL)
  await report($, 'Access I lacked: the staging database.')
  expect(seen.briefs).toEqual([FULL])
  expect(seen.inbox).toEqual([])
})
