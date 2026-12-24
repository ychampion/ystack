import { expect, test } from 'claude-code/testing'
import type { AgentSpawnInput, On } from 'claude-code'

// Wiring tests. One stand-in beneath the plugin plays the Agent tool: it records the input it got, starts the
// agent and sends its first model request, as the engine does; the others play the spawn and that request.
// `routed` is what each agent ended up running on. Every model call is recorded.

/** The test's own `$`: a stand-in's is held to the calls its module declares. */
type Engine = { agent: { spawn: (a: never) => Promise<{ deny?: string; agentId?: string }> }; turn: { step: (a: never) => AsyncIterable<unknown> } }
type Call = { model?: string; effort?: string; subagent_type?: string }
type Seen = { tool: Call[]; routed: { model?: string; effort?: unknown }[]; spawns: AgentSpawnInput[]; modelCalls: string[]; live: { id: string; status: string }[] }

/** The effort an agent has before any plugin: its call's, else this. */
const OWN = 'xhigh'

function host($: Engine, on: On, classifyAnswer?: string): Seen {
  const seen: Seen = { tool: [], routed: [], spawns: [], modelCalls: [], live: [] }
  on('tool.call', async (_, e) => {
    if (e.tool !== 'Agent') return { result: 'ok' }
    seen.tool.push({ model: e.model, effort: e.effort, subagent_type: e.subagent_type })
    const s = await $.agent.spawn({ tool_use_id: e.tool_use_id, prompt: e.prompt, description: e.description, subagentType: e.subagent_type ?? 'general-purpose', ...(e.subagent_type === 'fork' ? { fork: true } : {}), ...(e.model ? { model: e.model } : {}) } as never)
    if (s.deny !== undefined) return { deny: s.deny }
    for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'm', effort: e.effort ?? OWN, messageCount: 1, agentId: s.agentId } as never)) void c
    return { result: 'started' }
  })
  on('agent.spawn', async ($, e) => {
    seen.spawns.push({ ...e })
    const id = `a${seen.spawns.length}`
    seen.live.push({ id, status: 'running' })
    return { model: e.model ?? 'parent-model', agentId: id }
  })
  on('turn.step', async function* ($, e) {
    seen.routed.push({ model: seen.spawns.at(-1)?.model, effort: e.effort })
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null } as never
  })
  on('agent.list', () => ({ value: seen.live as never }))
  on('model.classify', async () => {
    seen.modelCalls.push('classify')
    return { value: classifyAnswer as never }
  })
  on('model.complete', async () => {
    seen.modelCalls.push('complete')
    return { value: { isAnswered: true, text: 'medium', usage: {} } as never }
  })
  on('model.fork', async () => {
    seen.modelCalls.push('fork')
    return { value: { isAnswered: true, text: 'medium', usage: {} } as never }
  })
  return seen
}

let calls = 0
const agent = (description: string, prompt: string, extra: object = {}) => ({ tool: 'Agent', tool_use_id: `toolu_${++calls}`, description, prompt, ...extra }) as never
const show = async ($: { command: { run: (a: never) => Promise<{ text?: string }> } }) => (await $.command.run({ command: 'model-router', args: '' } as never)).text ?? ''

test('by default the model is left to the session: a review gets high effort, a build medium; a lookup the fast model', async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Review the payment diff', 'Look for bugs.'))
  await $.tool.call(agent('Implement CSV export', 'Add an export button.'))
  await $.tool.call(agent('Locate the token refresh code', 'Return paths only.'))
  expect(seen.routed).toEqual([
    { model: undefined, effort: 'high' },
    { model: undefined, effort: 'medium' },
    { model: 'haiku', effort: OWN },
  ])
})

test('a banned model is replaced with the first allowed fallback and the dispatcher gets a note naming it', { options: { bannedModels: 'sonnet' } }, async ($, on) => {
  const seen = host($ as never, on)
  const r = await $.tool.call(agent('Locate config files', 'Paths only.', { model: 'sonnet' }))
  expect(seen.routed[0]?.model).toBe('opus')
  expect(r.context?.join('\n')).toContain('sonnet is banned')
})

test('an explicit model and effort that are allowed are kept', async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Review the auth diff', 'Careful.', { model: 'haiku', effort: 'low' }))
  expect(seen.routed[0]).toEqual({ model: 'haiku', effort: 'low' })
  // A named, non-generic agent type keeps its own model and effort.
  await $.tool.call(agent('Locate files', 'Paths.', { subagent_type: 'my-team:helper' }))
  expect(seen.routed[1]).toEqual({ model: undefined, effort: OWN })
  // general-purpose is routed.
  await $.tool.call(agent('Locate files', 'Paths.', { subagent_type: 'general-purpose' }))
  expect(seen.routed[2]?.model).toBe('haiku')
})

test('enforce: the table wins over explicit choices', { options: { enforce: true, strongModel: 'opus' } }, async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Review the auth diff', 'Careful.', { model: 'haiku', effort: 'low' }))
  expect(seen.routed[0]).toEqual({ model: 'opus', effort: 'high' })
  await $.tool.call(agent('Locate files', 'Paths.', { subagent_type: 'my-team:helper' }))
  expect(seen.routed[1]?.model).toBeUndefined()
})

test('enforce with listed agent types: a build sent to a high type runs at medium; another type is left alone', { options: { enforce: true, genericTypes: 'general-purpose, opus-high, opus-medium', reviewTier: 'medium', maxAgents: 0 } }, async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Build the settings page', 'Spec below.', { subagent_type: 'opus-high' }))
  expect(seen.routed[0]?.effort).toBe('medium')
  await $.tool.call(agent('Review PR 412', 'Diff below.', { subagent_type: 'opus-high' }))
  expect(seen.routed[1]?.effort).toBe('medium')
  await $.tool.call(agent('Security review of the login flow', 'Diff below.', { subagent_type: 'opus-medium' }))
  expect(seen.routed[2]?.effort).toBe('high')
  await $.tool.call(agent('Review the config parser', 'Diff below.', { subagent_type: 'opus-medium' }))
  expect(seen.routed[3]?.effort).toBe('high')
  await $.tool.call(agent('Locate the auth files', 'Paths.', { subagent_type: 'haiku-max' }))
  expect(seen.routed[4]).toEqual({ model: undefined, effort: OWN })
})

test('reviewTier high (default): a plain review stays at high effort', async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Review PR 412', 'Diff below.'))
  expect(seen.routed[0]?.effort).toBe('high')
})

test('model ids and efforts come from settings; a full id is applied at the spawn', { options: { strongModel: 'some-strong-model-1', fastModel: 'some-fast-model-1', mediumEffort: 'high' } }, async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Refactor the cart', 'Keep behaviour.'))
  expect(seen.routed[0]).toEqual({ model: 'some-strong-model-1', effort: 'high' })
  await $.agent.spawn({ prompt: 'Yes or no.', description: 'Poll the deploy' } as never)
  await $.agent.spawn({ prompt: 'x', description: 'Refactor the cart' } as never)
  expect(seen.spawns.slice(1).map(s => s.model)).toEqual(['some-fast-model-1', 'some-strong-model-1'])
})

test('classifier off: nothing is sent to any model, even for a task no rule matches', async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Summarize the meeting', 'Notes attached.'))
  await $.agent.spawn({ prompt: 'Notes attached.', description: 'Summarize the meeting' } as never)
  expect(seen.modelCalls).toEqual([])
  expect(seen.routed[0]).toEqual({ model: undefined, effort: 'medium' })
})

test('classifier off with unmatched=leave: an unmatched task is left alone', { options: { unmatched: 'leave' } }, async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Summarize the meeting', 'Notes attached.'))
  expect(seen.routed[0]).toEqual({ model: undefined, effort: OWN })
  expect(seen.modelCalls).toEqual([])
})

test('classifier haiku: asked only for a task no rule matches', { options: { classifier: 'haiku' } }, async ($, on) => {
  const seen = host($ as never, on, 'fast')
  await $.tool.call(agent('Review the diff', 'x'))
  expect(seen.modelCalls).toEqual([])
  await $.tool.call(agent('Summarize the meeting', 'Notes attached.'))
  expect(seen.modelCalls).toEqual(['classify'])
  expect(seen.routed[1]?.model).toBe('haiku')
})

test('a spawn with no Agent tool call (a workflow or another plugin) still gets its model', { options: { bannedModels: 'sonnet' } }, async ($, on) => {
  const seen = host($ as never, on)
  await $.agent.spawn({ prompt: 'Check every handler.', description: 'Security audit', model: 'sonnet' } as never)
  expect(seen.spawns[0]?.model).toBe('opus')
  expect(await show($ as never)).toContain("effort left as the caller set it")
})

test('/model-router shows the table and the last 20 decisions', async ($, on) => {
  const seen = host($ as never, on)
  const empty = await show($ as never)
  expect(empty).toContain('high (verification, review')
  expect(empty).toContain('No subagents routed this session yet.')
  for (let i = 0; i < 22; i++) {
    await $.tool.call(agent(`Implement step ${i}`, 'x'))
    for (const a of seen.live) a.status = 'completed'
  }
  const text = await show($ as never)
  expect(text).toContain('Last 20 decisions:')
  expect(text).toContain('Implement step 21: as asked, effort medium (medium: "implement" in the description)')
  expect(text).not.toContain('Implement step 1:')
})

test('review: a banned strongModel falls back, from the Agent tool and from a plugin', { options: { strongModel: 'opus', bannedModels: 'opus', fallbackModels: 'opus, sonnet' } }, async ($, on) => {
  const seen = host($ as never, on)
  const r = await $.tool.call(agent('Implement X', 'Build it.', { model: 'opus' }))
  expect(seen.routed[0]).toEqual({ model: 'sonnet', effort: 'medium' })
  expect(r.context?.join('\n')).toContain('runs on sonnet instead')
  await $.agent.spawn({ prompt: 'x', description: 'Review the diff' } as never)
  expect(seen.spawns.at(-1)?.model).toBe('sonnet')
})

// Auto mode reviews the Agent call before any plugin sees it, and refuses one that was changed since.
test('the Agent call reaches the engine exactly as it was sent, whatever the router decides', { options: { enforce: true, strongModel: 'opus', bannedModels: 'sonnet', genericTypes: 'general-purpose, opus-high', maxAgents: 0 } }, async ($, on) => {
  const seen = host($ as never, on)
  await $.tool.call(agent('Build the page', 'x', { subagent_type: 'opus-high' }))
  await $.tool.call(agent('Security review', 'x', { model: 'sonnet', effort: 'low' }))
  await $.tool.call(agent('Locate files', 'x'))
  expect(seen.tool).toEqual([
    { model: undefined, effort: undefined, subagent_type: 'opus-high' },
    { model: 'sonnet', effort: 'low', subagent_type: undefined },
    { model: undefined, effort: undefined, subagent_type: undefined },
  ])
  expect(seen.routed.slice(0, 2)).toEqual([
    { model: 'opus', effort: 'medium' },
    { model: 'opus', effort: 'high' },
  ])
})

test('an agent whose first request comes before its spawn answers still gets its effort', async ($, on) => {
  const efforts: unknown[] = []
  on('turn.start', async ($, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($, e) {
    efforts.push(e.effort)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null } as never
  })
  on('agent.spawn', async (_, e) => {
    await $.turn.start({ turnId: 't1', text: `${e.prompt}\n\nAdded by another plugin.`, agentId: 'early' } as never)
    for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'm', effort: 'high', messageCount: 1, agentId: 'early' } as never)) void c
    return { model: 'm', agentId: 'early' }
  })
  on('tool.call', async (_, e) => {
    if (e.tool === 'Agent') await $.agent.spawn({ tool_use_id: e.tool_use_id, prompt: e.prompt, description: e.description, subagentType: 'general-purpose' } as never)
    return { result: 'started' }
  })
  await $.tool.call(agent('Implement CSV export', 'Add a button.'))
  expect(efforts).toEqual(['medium'])
})

test('a fifth agent is refused while four run, and starts once one has finished', async ($, on) => {
  const seen = host($ as never, on)
  const five = await Promise.all([1, 2, 3, 4, 5].map(i => $.tool.call(agent(`Implement part ${i}`, `part ${i}`))))
  expect(five.filter(r => r.deny !== undefined).length).toBe(1)
  expect(five.find(r => r.deny !== undefined)?.deny).toContain('4 subagents are already running')
  seen.live[0]!.status = 'completed'
  expect((await $.tool.call(agent('Implement part 5', 'part 5'))).deny).toBeUndefined()
  expect((await $.tool.call(agent('Implement part 6', 'part 6'))).deny).toBeDefined()
})

test('a fork counts too: it carries the whole context', { options: { maxAgents: 2 } }, async ($, on) => {
  host($ as never, on)
  for (const i of [1, 2]) expect((await $.tool.call(agent(`Fork ${i}`, 'x', { subagent_type: 'fork' }))).deny).toBeUndefined()
  expect((await $.tool.call(agent('Fork 3', 'x', { subagent_type: 'fork' }))).deny).toBeDefined()
})

test('a call that never started an agent gives its place back', { options: { maxAgents: 1 } }, async ($, on) => {
  on('tool.call', () => ({ deny: 'not allowed' }))
  await $.tool.call(agent('Implement A', 'a'))
  expect((await $.tool.call(agent('Implement B', 'b'))).deny).toBe('not allowed')
})

test('the person raises the limit, by asking for a number or with the command; a plugin prompt does not', { options: { maxAgents: 1 } }, async ($, on) => {
  host($ as never, on)
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', async ($, e) => ({ text: e.text }) as never)
  const go = async () => (await $.tool.call(agent('Implement it', 'x'))).deny === undefined
  expect(await go()).toBe(true)
  expect(await go()).toBe(false)
  await $.prompt.submit({ text: 'use 9 agents', origin: { kind: 'plugin', name: 'other' } } as never)
  expect(await go()).toBe(false)
  const typed = (args: string, origin: object = { kind: 'composer' }) => $.command.run({ command: 'model-router', args, origin } as never) as Promise<{ text?: string }>
  expect((await typed('agents 9', { kind: 'plugin', name: 'other' })).text).toContain('only the user')
  expect(await go()).toBe(false)
  await typed('agents 2')
  expect(await go()).toBe(true)
  expect(await go()).toBe(false)
  await $.prompt.submit({ text: 'ok, use up to 3 agents', origin: { kind: 'composer' } } as never)
  expect(await go()).toBe(true)
  expect(await go()).toBe(false)
  expect((await typed('agents lots')).text).toContain('whole number')
})
