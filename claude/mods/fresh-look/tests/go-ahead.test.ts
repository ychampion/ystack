import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { askedSteps, isClear, isPlainYes, mayLimit, offerText, parseGoArgs, readYeses, repeatedSteps, personText, standingText } from '../hooks/goahead'

const NOW = Date.parse('2026-12-26T12:00:00Z')
const DAY = 24 * 3600 * 1000

test('the shipping steps a message ends by asking for', async () => {
  const cases: [string, string[]][] = [
    ['Tests pass.\n\nWant me to commit this, merge it into main and deploy the site?', ['commit', 'merge', 'deploy']],
    ['Ready for me to push these three commits to main?', ['push']],
    ['Do you want PR #12 merged into main?', ['merge']],
    ['Shall I open a pull request for this?', ['open pull requests for']],
    ['Committed and pushed. The site is deployed.', []],
    ['Want me to rename the helper too?', []],
    ['Did the deploy finish on your side?', []], // a question, not an ask
    ['Should I deploy?\n\nFirst part.\n\nSecond part.\n\nAll done.', []], // not at the end
  ]
  for (const [m, want] of cases) expect([m, askedSteps(m)]).toEqual([m, want])
})

test('a plain yes carries no condition', async () => {
  for (const t of ['yes', 'Yes, commit all', 'go', 'ok do it', 'u have my OK', 'ship it']) expect([t, isPlainYes(t)]).toEqual([t, true])
  for (const t of ['yes but not the deploy', 'no', 'ok, only commit', 'yes after the tests', 'ok, if you feel its right do it', 'yes?', 'go through the logs and tell me what you find in there, then we can talk', 'nah', 'yesterday it broke'])
    expect([t, isPlainYes(t)]).toEqual([t, false])
})

test('two yeses in a month make an offer, unless a standing yes names the step', async () => {
  const twice = [{ steps: ['push', 'deploy'], at: NOW - DAY }, { steps: ['push'], at: NOW }]
  expect(repeatedSteps(twice, [], NOW)).toEqual(['push'])
  expect(repeatedSteps(twice, [{ text: 'push when green', at: NOW }], NOW)).toEqual([])
  expect(repeatedSteps([{ steps: ['push'], at: NOW - 40 * DAY }, { steps: ['push'], at: NOW }], [], NOW)).toEqual([])
  expect(offerText(['commit', 'push', 'deploy'])).toBe('/go-ahead commit, push and deploy my own work here once its tests pass')
})

test('arguments, damaged stores and the words Claude gets', async () => {
  expect(parseGoArgs('')).toEqual({ kind: 'list' })
  expect(parseGoArgs('--everywhere')).toEqual({ kind: 'list' })
  expect(parseGoArgs('remove 2')).toEqual({ kind: 'remove', n: 2 })
  expect(parseGoArgs('remove stale branches')).toEqual({ kind: 'add', text: 'remove stale branches', isEverywhere: false })
  expect(parseGoArgs('--everywhere commit my work')).toEqual({ kind: 'add', text: 'commit my work', isEverywhere: true })
  expect(readYeses([{ text: 'a', at: 1 }, { text: 2 }, null, 'x'])).toEqual([{ text: 'a', at: 1 }])
  const said = standingText([{ text: 'push once green', at: NOW }])
  expect(said).toContain('"push once green" (2026-12-26)')
  expect(said).toContain('nothing more')
})

type Seen = { briefs: string[]; asked: string[]; toasts: string[]; offers: string[]; contexts: string[][] }

type Past = { role: string; text: string }[]
function engine(on: On, verdict = 'CAUTION\nThey approved it.', past: Past | 'broken' = [], limit = 'CLEAR'): Seen {
  const seen: Seen = { briefs: [], asked: [], toasts: [], offers: [], contexts: [] }
  const kept = new Map<string, unknown>()
  mock.clock(on, { now: NOW })
  on('store.get' as never, ((_: unknown, e: { key: string }) => ({ value: kept.get(e.key) })) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => (kept.set(e.key, e.value), { value: undefined })) as never)
  on('session.root' as never, (() => ({ value: 'C:\\work\\site' })) as never)
  on('session.messages' as never, (() => {
    if (past === 'broken') throw new Error('no transcript')
    return { value: past }
  }) as never)
  on('agent.spawn' as never, ((_: unknown, e: { prompt: string }) => (seen.briefs.push(e.prompt), { model: 'opus', agentId: `a${seen.briefs.length}` })) as never)
  on('classic.SubagentStop', () => ({}))
  on('session.model' as never, (() => ({ value: 'claude-opus-5-6' })) as never)
  on('model.complete', (_, e) => {
    const { prompt, system } = e as unknown as { prompt: string; system: string }
    const isLimitCheck = system.startsWith('A person approved')
    if (!isLimitCheck) seen.asked.push(prompt)
    return { value: { isAnswered: true, text: isLimitCheck ? limit : verdict, usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push((e as unknown as { text: string }).text)
    return { value: undefined }
  })
  on('prompt.suggest' as never, ((_: unknown, e: { text: string }) => (seen.offers.push(e.text), { isShown: true })) as never)
  on('prompt.submit', (_, e) => {
    seen.contexts.push([...(e.context ?? [])])
    return { text: e.text } as never
  })
  on('session.compact', (_, e) => ({ messages: e.messages }) as never)
  on('classic.Stop', () => ({}))
  return seen
}

const say = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as Parameters<typeof $.prompt.submit>[0])
const stop = ($: Engine, message: string) => $.classic.Stop({ stop_hook_active: false, last_assistant_message: message } as Parameters<typeof $.classic.Stop>[0])
const go = ($: Engine, args: string, kind = 'composer') => $.command.run({ command: 'go-ahead', args, origin: { kind } } as never) as Promise<{ text: string; context?: string[] }>
const ASKS = 'All tests pass.\n\nWant me to commit this and push it to main?'

test('a standing yes reaches Claude at once, in the next session and after a compaction', async ($, on) => {
  const seen = engine(on)
  const r = await go($, 'commit and push my work here once its tests pass')
  expect(r.context?.[0]).toContain('commit and push my work here')
  await say($, 'fix the bug')
  await say($, 'and the typo')
  await $.session.compact({ messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  await say($, 'go on')
  expect(seen.contexts.map(c => c.some(t => t.includes('commit and push my work here')))).toEqual([true, false, true])
})

test('only the person can give or take one back', async ($, on) => {
  engine(on)
  for (const kind of ['sdk', 'plugin', 'peer', 'scheduled-trigger', 'unclassified']) expect((await go($, 'push everything', kind)).text).toContain('Only you')
  expect((await go($, '')).text).toContain('No standing yes')
  await go($, 'push my work')
  expect((await go($, 'remove 1', 'sdk')).text).toContain('Only you')
  expect((await go($, '')).text).toContain('1. push my work')
  expect((await go($, 'remove 1')).context?.[0]).toContain('took back')
  expect((await go($, '')).text).toContain('No standing yes')
})

test('asking again for an approved step is judged with the approval, and sent back', async ($, on) => {
  const seen = engine(on)
  await say($, 'fix the bug')
  expect((await stop($, ASKS)).block).toBeUndefined()
  expect(seen.asked).toHaveLength(0) // no standing yes: an ask to push is a needed stop, no model call
  await go($, 'commit and push my work')
  await say($, 'fix the other bug')
  expect((await stop($, ASKS)).block).toContain('a fresh copy of you')
  expect(seen.asked[0]).toContain('<standing_yes>\ncommit and push my work\n</standing_yes>')
})

test('a limit said many messages ago still reaches the judge; too much to show means the stop stands', async ($, on) => {
  const seen = engine(on, 'NEEDED\nThey said not to push yet.')
  await go($, 'commit and push my work')
  await say($, 'fix the bug, but do not push today')
  for (const t of ['a', 'b', 'c', 'd', 'e']) await say($, `now part ${t}`)
  expect((await stop($, ASKS)).block).toBeUndefined()
  expect(seen.asked[0]).toContain('do not push today')
  await say($, 'x'.repeat(41_000))
  expect((await stop($, ASKS)).block).toBeUndefined()
  expect(seen.asked).toHaveLength(1)
})

test('the second plain yes brings one offer, and nothing is recorded by it', async ($, on) => {
  const seen = engine(on)
  await say($, 'fix the bug')
  for (let i = 0; i < 4; i++) {
    await stop($, ASKS)
    await say($, 'yes')
  }
  await stop($, 'Pushed.')
  expect(seen.offers).toEqual(['/go-ahead commit and push my own work here once its tests pass'])
  expect((await go($, '')).text).toContain('No standing yes')
})

test('a yes with a condition is not counted', async ($, on) => {
  const seen = engine(on)
  await say($, 'fix the bug')
  for (let i = 0; i < 3; i++) {
    await stop($, ASKS)
    await say($, 'yes but only commit')
  }
  await stop($, 'Committed.')
  expect(seen.offers).toEqual([])
})

const spawn = ($: Engine, prompt: string, more = {}) => $.agent.spawn({ prompt, description: 'x', subagentType: 'general-purpose', ...more } as never)

test('every new subagent is told how careful to be, and gets the standing yes', async ($, on) => {
  const seen = engine(on)
  await say($, 'fix the bug')
  await spawn($, 'Fix it.')
  expect(seen.briefs[0]).toContain('Fix it.\n\nHow to work: act on what you know')
  expect(seen.briefs[0]).not.toContain('standing yes')
  await go($, 'commit and push my work')
  await spawn($, 'Fix the other one.')
  expect(seen.briefs[1]).toContain('"commit and push my work"')
  expect(seen.briefs[1]).toContain('the brief wins')
  await spawn($, 'Go on.', { resume: 'a1' })
  expect(seen.briefs[2]).toBe('Go on.')
  const r = await $.classic.SubagentStop({ agent_id: 'a2', stop_hook_active: false, last_assistant_message: ASKS } as never)
  expect((r as { block?: string }).block).toContain('a fresh copy of you')
})

test('a limit the person typed keeps the yes from subagents, who cannot see it', async ($, on) => {
  const seen = engine(on)
  await go($, 'commit and push my work')
  await say($, 'fix the bug, but do not push yet')
  await spawn($, 'Fix it.')
  expect(seen.briefs[0]).not.toContain('standing yes')
  for (const t of ['I want to look before you merge', 'hold the deploy', 'only commit']) expect([t, mayLimit([t])]).toEqual([t, true])
  for (const t of ['fix the login bug', 'push it', 'the footer is not aligned']) expect([t, mayLimit([t])]).toEqual([t, false])
})

test('a limit from before a resume, or one only the model sees, keeps the yes back', async ($, on) => {
  const seen = engine(on, undefined, [{ role: 'user', text: 'fix it but do not push yet' }])
  await go($, 'commit and push my work')
  await spawn($, 'Fix it.') // no prompt typed since the resume
  expect(seen.briefs[0]).not.toContain('standing yes')
})

test('the model check has to say CLEAR', async ($, on) => {
  const seen = engine(on, undefined, [], 'LIMITED')
  await go($, 'commit and push my work')
  await say($, 'nobody else should see this for now')
  await spawn($, 'Fix it.')
  expect(seen.briefs[0]).not.toContain('standing yes')
  expect([isClear('CLEAR'), isClear('Not clear'), isClear('')]).toEqual([true, false, false])
})

test('a yes taken back while a subagent works no longer counts at its stop', async ($, on) => {
  engine(on)
  await go($, 'commit and push my work')
  await say($, 'fix the bug')
  await spawn($, 'Fix it.')
  await go($, 'remove 1')
  const r = await $.classic.SubagentStop({ agent_id: 'a1', stop_hook_active: false, last_assistant_message: ASKS } as never)
  expect((r as { block?: string }).block).toBeUndefined()
})

test('the words typed after a slash command count, harness text does not', async () => {
  expect(personText('<command-name>/review</command-name><command-args>but do not push</command-args>')).toBe('but do not push')
  expect(personText('<command-name>/go-ahead</command-name><command-args>push my work</command-args>')).toBeUndefined()
  expect(personText('<task-notification>x</task-notification>')).toBeUndefined()
  expect(personText('fix it')).toBe('fix it')
  for (const t of ['keep it local', 'deploy? let me review it', 'Fix it. Then wait. I will push.']) expect([t, mayLimit([t])]).toEqual([t, true])
})

test('when earlier prompts cannot be read, a standing yes overrides no stop', async ($, on) => {
  const seen = engine(on, undefined, 'broken')
  await go($, 'commit and push my work')
  await say($, 'fix the bug')
  expect((await stop($, ASKS)).block).toBeUndefined()
  await spawn($, 'Fix it.')
  expect(seen.briefs[0]).not.toContain('standing yes')
})

test('nor after a resume from a summary, which has lost them', async ($, on) => {
  engine(on, undefined, [{ role: 'user', text: 'This session is being continued from a previous conversation that ran out of context.' }])
  await go($, 'commit and push my work')
  await say($, 'fix the bug')
  expect((await stop($, ASKS)).block).toBeUndefined()
})

test('the setting turns it off', { options: { goAhead: false } }, async ($, on) => {
  const seen = engine(on)
  await say($, 'fix the bug')
  for (let i = 0; i < 3; i++) {
    await stop($, ASKS)
    await say($, 'yes')
  }
  expect(seen.offers).toEqual([])
})
