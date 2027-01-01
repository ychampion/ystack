import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
  AGENT_NOTE,
  COMPACT_NOTE,
  type Usage,
  collapseDeferred,
  compactInstructions,
  compactListing,
  findSkills,
  firstSentence,
  freezePlan,
  isProtectedAttachment,
  parseInstructions,
  parseListing,
  shouldAutoDefer,
  skillDescription,
} from '../hooks/diet.ts'

const LISTING = [
  'The following skills are available for use with the Skill tool:',
  '',
  '- browse: Drive a real browser: open a page, click through a flow. (kit)',
  '- careful',
  '- claude-api: Reference for the API.',
  'TRIGGER when the prompt names the API.',
  '- marketing:seo-audit: Audit a site for search ranking problems.',
  '- taste (design-taste): Art direction for landing pages.',
].join('\n')

test('the skill listing parses, run-on descriptions included', async () => {
  const { head, entries } = parseListing(LISTING)
  expect(head[0]).toContain('The following skills')
  expect(entries.map(e => e.id)).toEqual(['browse', 'careful', 'claude-api', 'marketing:seo-audit', 'taste'])
  expect(entries[2]?.description).toBe('Reference for the API.\nTRIGGER when the prompt names the API.')
  expect(entries[4]?.label).toBe('taste (design-taste)')
})

test('compaction keeps every skill name and full text for recent ones', async () => {
  const out = compactListing(LISTING, new Set(['claude-api']))
  for (const name of ['- browse', '- careful', '- claude-api: Reference for the API.', '- marketing:seo-audit', '- taste (design-taste)']) expect(out).toContain(name)
  expect(out).toContain('TRIGGER when the prompt names the API.')
  expect(out).not.toContain('Drive a real browser')
  expect(out).not.toContain('search ranking')
  expect(out).toContain(COMPACT_NOTE)
  expect(parseListing(out).entries.length).toBe(5)
})

test('find_skill ranks by name, then by description', async () => {
  const { entries } = parseListing(LISTING)
  expect(findSkills(entries, 'seo')[0]?.id).toBe('marketing:seo-audit')
  expect(findSkills(entries, 'landing pages')[0]?.id).toBe('taste')
  expect(findSkills(entries, 'zzz')).toEqual([])
})

const U = (id: string, at: number, tools: string[]): Usage & { id: string } => ({
  id,
  at,
  tools: Object.fromEntries(tools.map(t => [t, 1])),
  skills: {},
})

test('auto-defer: only unused plugin and MCP tools, only with enough history, never core', async () => {
  const history = [U('s1', 1, ['mcp__a__x']), U('s2', 2, ['Bash']), U('s3', 3, ['Read']), U('now', 4, ['mcp__b__y'])]
  const plan = freezePlan(history, 'now', 3, 10)
  expect(plan.historyCount).toBe(3)
  expect(plan.recentTools).toEqual(['Bash', 'Read', 'mcp__a__x'])
  const mcp = (tool: string) => ({ tool, providerPlugin: 'mcp:server', isDeferred: false })
  expect(shouldAutoDefer(mcp('mcp__a__x'), plan, 3)).toBe(false)
  expect(shouldAutoDefer(mcp('mcp__b__y'), plan, 3)).toBe(true) // used only in this session: decisions are frozen at its start
  expect(shouldAutoDefer({ tool: 'Bash', providerPlugin: 'mcp:x', isDeferred: false }, plan, 3)).toBe(false)
  expect(shouldAutoDefer({ tool: 'NotebookEdit', providerPlugin: 'engine', isDeferred: false }, plan, 3)).toBe(false)
  expect(shouldAutoDefer(mcp('mcp__b__y'), plan, 20)).toBe(false) // not enough history
  expect(shouldAutoDefer(mcp('mcp__b__y'), { ...plan, isRestored: true }, 3)).toBe(false)
})

test('reminders that make things reachable are never dropped', async () => {
  for (const t of ['skill_listing', 'deferred_tools_delta', 'agent_listing_delta', 'file', 'nested_memory', 'queued_command']) expect(isProtectedAttachment(t)).toBe(true)
  expect(isProtectedAttachment('todo_reminder')).toBe(false)
  expect(isProtectedAttachment('total_tokens_reminder')).toBe(false)
})

// An in-memory $.store, session id and clock beneath the plugin, standing for the engine.
function engine(on: On, seed: Record<string, unknown> = {}, surfaces: string[] = ['terminal'], limit = 4 * 1024 * 1024) {
  const store = new Map<string, unknown>(Object.entries(seed))
  const invalidated: string[] = []
  on('session.id', () => ({ value: 'now' }))
  on('clock.now', () => ({ value: 100 }))
  on('session.surfaces', () => ({ value: surfaces as never }))
  const versions = new Map<string, number>()
  const version = (key: string) => versions.get(key) ?? (store.has(key) ? 1 : 0)
  on('store.get', (_, e) => ({ value: store.get(e.key), version: version(e.key) }))
  on('store.set', (_, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== version(e.key)) return { value: { isSet: false, version: version(e.key) } }
    const next = new Map(store).set(e.key, e.value)
    if (JSON.stringify(Object.fromEntries(next)).length > limit) throw new Error('store over its limit')
    versions.set(e.key, version(e.key) + 1)
    store.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: { isSet: true, version: version(e.key) } }
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('ui.invalidate', (_, e) => {
    invalidated.push(String((e as { event?: unknown }).event))
    return { value: undefined }
  })
  return { store, invalidated }
}

const MCP = { plugin: 'mcp:server', tier: 'user' } as const

test('tool calls and skills are counted per session', async ($, on) => {
  const { store } = engine(on)
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Skill', skill: 'browse' })
  await $.tool.call({ tool: 'Skill', skill: 'browse' })
  const u = store.get('usage:now') as Usage
  expect(u.tools).toEqual({ Bash: 1, Skill: 2 })
  expect(u.skills).toEqual({ browse: 2 })
})

test('autoDefer moves an unused MCP tool behind tool search and leaves core and used ones', { options: { autoDefer: true, unusedSessions: 2 } }, async ($, on) => {
  engine(on, { 'usage:a': { at: 1, tools: { mcp__s__used: 1 }, skills: {} }, 'usage:b': { at: 2, tools: { Read: 3 }, skills: {} } })
  on('tool.describe', (_, e) => ({ description: e.description }))
  const unused = await $.tool.describe({ tool: 'mcp__s__unused', description: 'Unused tool.', provider: MCP } as Parameters<typeof $.tool.describe>[0])
  const used = await $.tool.describe({ tool: 'mcp__s__used', description: 'Used tool.', provider: MCP } as Parameters<typeof $.tool.describe>[0])
  const core = await $.tool.describe({ tool: 'Bash', description: 'Shell.', provider: { plugin: 'engine', tier: 'core' } } as Parameters<typeof $.tool.describe>[0])
  expect(unused.isDeferred).toBe(true)
  expect(used.isDeferred).toBeUndefined()
  expect(core.isDeferred).toBeUndefined()
})

test('autoDefer can be turned off', { options: { autoDefer: false } }, async ($, on) => {
  engine(on, { 'usage:a': { at: 1, tools: {}, skills: {} } })
  on('tool.describe', (_, e) => ({ description: e.description }))
  const r = await $.tool.describe({ tool: 'mcp__s__unused', description: 'Unused tool.', provider: MCP } as Parameters<typeof $.tool.describe>[0])
  expect(r.isDeferred).toBeUndefined()
})

test('/diet defer, refusal for core tools, and /diet restore', async ($, on) => {
  const { invalidated } = engine(on)
  on('tool.describe', (_, e) => ({ description: e.description }))
  type Cmd = Parameters<typeof $.command.run>[0]
  await $.tool.describe({ tool: 'mcp__s__big', description: 'A big tool.', provider: MCP } as Parameters<typeof $.tool.describe>[0])
  expect((await $.command.run({ command: 'diet', args: 'defer Bash' } as Cmd)).text).toContain('core tool')
  const said = (await $.command.run({ command: 'diet', args: 'defer mcp__s__big' } as Cmd)).text ?? ''
  expect(said).toContain('loads on demand')
  expect(said).toContain('without the prompt cache')
  expect(invalidated).toContain('tool.describe')
  const again = await $.tool.describe({ tool: 'mcp__s__big', description: 'A big tool.', provider: MCP } as Parameters<typeof $.tool.describe>[0])
  expect(again.isDeferred).toBe(true)
  expect((await $.command.run({ command: 'diet', args: 'restore' } as Cmd)).text).toContain('Automatic changes are off')
  const after = await $.tool.describe({ tool: 'mcp__s__big', description: 'A big tool.', provider: MCP } as Parameters<typeof $.tool.describe>[0])
  expect(after.isDeferred).toBeUndefined()
})

test('compactSkills is on by default: it shortens the listing; find_skill returns the descriptions', async ($, on) => {
  engine(on, { 'usage:a': { at: 1, tools: { Skill: 1 }, skills: { 'claude-api': 1 } } })
  on('command.register', () => ({ value: { command: 'diet' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__prompt-diet__find_skill' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'unanswered' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const r = await $.prompt.attachment({ type: 'skill_listing', text: LISTING, origin: { kind: 'engine' } } as Parameters<typeof $.prompt.attachment>[0])
  expect(r.text).toContain('- claude-api: Reference for the API.')
  expect(r.text).not.toContain('Drive a real browser')
  const found = await $.tool.call({ tool: 'mcp__prompt-diet__find_skill', query: 'browser' } as unknown as Parameters<typeof $.tool.call>[0])
  expect(String(found.result)).toContain('browse: Drive a real browser')
})

test('find_skill reads the description of a skill that settings list by name only', async ($, on) => {
  engine(on)
  on('command.register', () => ({ value: { command: 'diet' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__prompt-diet__find_skill' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'unanswered' }))
  on('env.get' as never, ((_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/me' : undefined })) as never)
  on('fs.read' as never, ((_: unknown, e: { path: string }) => ({ value: e.path.replace(/\\/g, '/').endsWith('/home/me/.claude/skills/flaky-test/SKILL.md') ? '---\nname: flaky-test\ndescription: >-\n  Hunt down a test that fails\n  sometimes.\n---\n' : undefined })) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.attachment({ type: 'skill_listing', text: `${LISTING}\n- flaky-test`, origin: { kind: 'engine' } } as Parameters<typeof $.prompt.attachment>[0])
  const found = await $.tool.call({ tool: 'mcp__prompt-diet__find_skill', query: 'hunt sometimes' } as unknown as Parameters<typeof $.tool.call>[0])
  expect(String(found.result)).toContain('flaky-test: Hunt down a test that fails sometimes.')
})

test('skillDescription reads plain, quoted and folded descriptions', () => {
  expect(skillDescription('---\nname: a\ndescription: "One line."\n---\nbody')).toBe('One line.')
  expect(skillDescription('---\r\nname: a\r\ndescription: >-\r\n  Two\r\n  lines.\r\nlicense: MIT\r\n---\r\n')).toBe('Two lines.')
  expect(skillDescription('no frontmatter')).toBe('')
})

test('the listing is untouched with compactSkills off', { options: { compactSkills: false } }, async ($, on) => {
  engine(on)
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  const r = await $.prompt.attachment({ type: 'skill_listing', text: LISTING, origin: { kind: 'engine' } } as Parameters<typeof $.prompt.attachment>[0])
  expect(r.text).toBe(LISTING)
})

test('/diet measures what was sent and /diet drop leaves a reminder out', async ($, on) => {
  engine(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'x'.repeat(4000), scope: 'shared' as const }] }))
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  type Cmd = Parameters<typeof $.command.run>[0]
  type Att = Parameters<typeof $.prompt.attachment>[0]
  await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as Parameters<typeof $.prompt.compose>[0])
  await $.prompt.attachment({ type: 'todo_reminder', text: 'y'.repeat(400), origin: { kind: 'engine' } } as Att)
  expect((await $.command.run({ command: 'diet', args: '' } as Cmd)).text).toContain('About 1.1k tokens')
  expect((await $.command.run({ command: 'diet', args: 'drop skill_listing' } as Cmd)).text).toContain('never left out')
  expect((await $.command.run({ command: 'diet', args: 'drop todo_reminder' } as Cmd)).text).toContain('left out for the rest of this session')
  const r = await $.prompt.attachment({ type: 'todo_reminder', text: 'y'.repeat(400), origin: { kind: 'engine' } } as Att)
  expect(r.text).toBeNull()
})

const AGENTS = [
  'Available agent types for the Agent tool:',
  '- Explore: Read-only search agent for broad searches. (Tools: Read, Grep)',
  '- opus-medium: Default builder for delegated work. (Tools: *)',
  '- rails-reviewer: Reviews Rails code. Rails projects only. (Tools: *)',
  '',
  'When you launch multiple agents for independent work, send them in a single message.',
].join('\n')

test('headless runs and interactive sessions keep separate histories; old records are told apart by StructuredOutput', async () => {
  const history = [
    { id: 'i1', at: 1, tools: { mcp__openbase__navigate: 1 }, skills: {}, isInteractive: true },
    { id: 'h1', at: 2, tools: { Read: 1, StructuredOutput: 1 }, skills: {} },
    { id: 'h2', at: 3, tools: { Grep: 1 }, skills: {}, isInteractive: false },
    { id: 'i2', at: 4, tools: { Bash: 1 }, skills: {}, agents: { 'opus-medium': 1 } },
  ] as (Usage & { id: string })[]
  const live = freezePlan(history, 'now', 20, 10, true)
  expect(live.historyCount).toBe(2)
  expect(live.recentTools).toEqual(['Bash', 'mcp__openbase__navigate'])
  expect(live.recentAgents).toEqual(['opus-medium'])
  expect(live.agentHistoryCount).toBe(1)
  const headless = freezePlan(history, 'now', 20, 10, false)
  expect(headless.historyCount).toBe(2)
  expect(headless.recentTools).toEqual(['Grep', 'Read', 'StructuredOutput'])
})

test('the agent listing keeps its closing note and full text for recent types', async () => {
  const out = compactListing(AGENTS, new Set(['opus-medium']), AGENT_NOTE, true)
  expect(out).toContain('- opus-medium: Default builder for delegated work. (Tools: *)')
  expect(out).toContain('- Explore\n')
  expect(out).not.toContain('Rails projects only')
  expect(out).toContain('When you launch multiple agents for independent work, send them in a single message.')
  expect(out).toContain(AGENT_NOTE)
  expect(compactListing(AGENTS, new Set(['Explore', 'opus-medium', 'rails-reviewer']), AGENT_NOTE, true)).toBe(AGENTS)
})

test('a large server’s deferred tools are named once; used ones and small servers stay listed', async () => {
  const big = Array.from({ length: 12 }, (_, i) => `mcp__rea__tool_${i}`)
  const text = ['The following deferred tools are now available via ToolSearch:', ...big, 'mcp__vault__vault_list', 'Read', 'mcp___hypothesi_tauri-mcp-server__x'].join('\n')
  const out = collapseDeferred(text, new Set(['mcp__rea__tool_3']))
  expect(out).toContain('The following deferred tools are now available via ToolSearch:')
  expect(out).toContain('mcp__rea__tool_3\n')
  expect(out).toContain('mcp__rea__* (11 more tools of this server')
  expect(out).not.toContain('mcp__rea__tool_4')
  expect(out).toContain('mcp__vault__vault_list')
  expect(out).toContain('mcp___hypothesi_tauri-mcp-server__x')
  expect(out).toContain('Read')
  const small = ['header:', 'mcp__a__x', 'mcp__a__y'].join('\n')
  expect(collapseDeferred(small, new Set())).toBe(small)
})

const LONG = 'Use the tools in this order. '.repeat(20)
const INSTRUCTIONS = [
  '# MCP Server Instructions',
  '',
  'The following MCP servers have provided instructions:',
  '',
  '## claude.ai Microsoft Learn',
  '# Microsoft Learn MCP Server',
  '',
  'This server gives structured access to docs. More here.',
  '## Tools',
  LONG,
  '',
  '## openbase',
  'OpenBase drives a real Chrome. ' + LONG,
  '',
  '## producthunt',
  'Product Hunt is where new tech products launch: apps,',
  'tools and MCP servers. ' + LONG,
  '',
  '## vault',
  'Short note.',
].join('\n')

test('MCP instructions: only known server headings split; unused long ones are cut to a sentence', async () => {
  const known = new Set(['claude_ai_Microsoft_Learn', 'openbase', 'producthunt', 'vault'])
  const { blocks } = parseInstructions(INSTRUCTIONS, known)
  expect(blocks.map(b => b.name)).toEqual(['claude.ai Microsoft Learn', 'openbase', 'producthunt', 'vault'])
  expect(firstSentence(blocks[2]?.body ?? '')).toBe('Product Hunt is where new tech products launch: apps, tools and MCP servers.')
  expect(blocks[0]?.body).toContain('## Tools')
  expect(firstSentence(blocks[0]?.body ?? '')).toBe('This server gives structured access to docs.')
  const out = compactInstructions(INSTRUCTIONS, known, new Set(['openbase']))
  expect(out).toContain('## Tools') // a block holding a heading may hold an unknown server: kept whole
  expect(out).toContain('## producthunt\nProduct Hunt is where new tech products launch: apps, tools and MCP servers. (Unused lately, so shortened:')
  expect(out).toContain('OpenBase drives a real Chrome. Use the tools')
  expect(out).toContain('## vault\nShort note.')
  expect(out.startsWith('# MCP Server Instructions')).toBe(true)
  expect(compactInstructions(INSTRUCTIONS, new Set(), new Set())).toBe(INSTRUCTIONS)
})

test('agent types are counted, general-purpose when none is named', async ($, on) => {
  const { store } = engine(on)
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p', subagent_type: 'opus-medium' } as unknown as Parameters<typeof $.tool.call>[0])
  await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p' } as unknown as Parameters<typeof $.tool.call>[0])
  const u = store.get('usage:now') as Usage
  expect(u.agents).toEqual({ 'opus-medium': 1, 'general-purpose': 1 })
  expect(u.isInteractive).toBe(true)
})

test('compactListings: agents and server instructions wait for history; find_skill reads them back', { options: { unusedSessions: 2 } }, async ($, on) => {
  const seed = (n: number) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [`usage:s${i}`, { at: i + 1, tools: { mcp__openbase__navigate: 1 }, skills: {}, agents: { 'opus-medium': 1 }, isInteractive: true }]))
  engine(on, seed(2))
  on('command.register', () => ({ value: { command: 'diet' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__prompt-diet__find_skill' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'unanswered' }))
  type Att = Parameters<typeof $.prompt.attachment>[0]
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const deferred = ['Deferred tools:', 'mcp__claude_ai_Microsoft_Learn__search', 'mcp__openbase__navigate', 'mcp__producthunt__search', 'mcp__vault__vault_list'].join('\n')
  await $.prompt.attachment({ type: 'deferred_tools_delta', text: deferred, origin: { kind: 'engine' } } as Att)
  const agents = await $.prompt.attachment({ type: 'agent_listing_delta', text: AGENTS, origin: { kind: 'engine' } } as Att)
  expect(agents.text).toContain('- opus-medium: Default builder')
  expect(agents.text).not.toContain('Rails projects only')
  const ins = await $.prompt.attachment({ type: 'mcp_instructions_delta', text: INSTRUCTIONS, origin: { kind: 'engine' } } as Att)
  expect(ins.text).toContain('Unused lately, so shortened')
  expect(ins.text).toContain('OpenBase drives a real Chrome. Use the tools')
  const found = String((await $.tool.call({ tool: 'mcp__prompt-diet__find_skill', query: 'rails' } as unknown as Parameters<typeof $.tool.call>[0])).result)
  expect(found).toContain('agent rails-reviewer: Reviews Rails code.')
  const server = String((await $.tool.call({ tool: 'mcp__prompt-diet__find_skill', query: 'microsoft learn' } as unknown as Parameters<typeof $.tool.call>[0])).result)
  expect(server).toContain('## Tools')
})

test('compactListings leaves agents and instructions alone without enough history', { options: { unusedSessions: 5 } }, async ($, on) => {
  engine(on)
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  type Att = Parameters<typeof $.prompt.attachment>[0]
  const agents = await $.prompt.attachment({ type: 'agent_listing_delta', text: AGENTS, origin: { kind: 'engine' } } as Att)
  expect(agents.text).toBe(AGENTS)
})

test('a run with no surfaces (claude -p, SDK, workflow agent) is headless: it records and reads the headless history', { options: { unusedSessions: 1 } }, async ($, on) => {
  const { store } = engine(on, { 'usage:i': { at: 1, tools: { mcp__s__used: 1 }, skills: {}, isInteractive: true } }, [])
  on('tool.describe', (_, e) => ({ description: e.description }))
  on('tool.call', () => ({ result: {} }))
  const r = await $.tool.describe({ tool: 'mcp__s__used', description: 'Used in an interactive session only.', provider: MCP } as Parameters<typeof $.tool.describe>[0])
  expect(r.isDeferred).toBeUndefined() // no headless history yet
  await $.tool.call({ tool: 'Read', file_path: '/x' } as unknown as Parameters<typeof $.tool.call>[0])
  expect((store.get('usage:now') as Usage).isInteractive).toBe(false)
})

test('the agent listing waits for sessions that recorded agent types, not just any history', { options: { unusedSessions: 2 } }, async ($, on) => {
  engine(on, { 'usage:a': { at: 1, tools: { Agent: 1 }, skills: {}, isInteractive: true }, 'usage:b': { at: 2, tools: { Read: 1 }, skills: {}, isInteractive: true } })
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  const r = await $.prompt.attachment({ type: 'agent_listing_delta', text: AGENTS, origin: { kind: 'engine' } } as Parameters<typeof $.prompt.attachment>[0])
  expect(r.text).toBe(AGENTS)
})

test('a list of removed deferred tools is never collapsed', async () => {
  const gone = Array.from({ length: 12 }, (_, i) => `mcp__rea__tool_${i}`)
  const text = ['The following deferred tools are no longer available. ToolSearch will return no match for them:', ...gone].join('\n')
  expect(collapseDeferred(text, new Set())).toBe(text)
  const mixed = ['The following deferred tools are now available via ToolSearch:', ...gone, '', 'The following deferred tools are no longer available:', ...gone].join('\n')
  const out = collapseDeferred(mixed, new Set())
  expect(out.split('mcp__rea__*').length - 1).toBe(1)
  expect(out).toContain('no longer available:\nmcp__rea__tool_0')
})

test('the last server block keeps a closing notice: it is never cut', async () => {
  const text = ['# MCP Server Instructions', '', '## rea', LONG, '', 'The following MCP servers have disconnected: x.'].join('\n')
  expect(compactInstructions(text, new Set(['rea']), new Set())).toBe(text)
})

test('find_skill keeps full text when a listing comes back shortened (invalidate, resume)', { options: { unusedSessions: 1 } }, async ($, on) => {
  engine(on, { 'usage:a': { at: 1, tools: {}, skills: {}, agents: {}, isInteractive: true } })
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'unanswered' }))
  type Att = Parameters<typeof $.prompt.attachment>[0]
  const first = await $.prompt.attachment({ type: 'agent_listing_delta', text: AGENTS, origin: { kind: 'engine' } } as Att)
  expect(first.text).not.toContain('Rails projects only')
  await $.prompt.attachment({ type: 'agent_listing_delta', text: first.text ?? '', origin: { kind: 'engine' } } as Att)
  const found = String((await $.tool.call({ tool: 'mcp__prompt-diet__find_skill', query: 'rails' } as unknown as Parameters<typeof $.tool.call>[0])).result)
  expect(found).toContain('agent rails-reviewer: Reviews Rails code.')
})

test('find_skill answers from the stored catalog after a reload', async ($, on) => {
  engine(on, { 'catalog:now': [{ id: 'rails-reviewer', label: 'rails-reviewer', description: 'Reviews Rails code.', kind: 'agent' }] })
  on('tool.call', () => ({ result: 'unanswered' }))
  const found = String((await $.tool.call({ tool: 'mcp__prompt-diet__find_skill', query: 'rails' } as unknown as Parameters<typeof $.tool.call>[0])).result)
  expect(found).toContain('agent rails-reviewer: Reviews Rails code.')
})

const skillsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `skill-${i}`, label: `skill-${i}`, description: `Does thing ${i}. ${'x'.repeat(200)}` }))
const listing = (text: string) => ({ type: 'skill_listing', text, origin: { kind: 'engine' } }) as const

test('a store that refuses every write does not turn the shortening off', async ($, on) => {
  engine(on, {}, ['terminal'], 0)
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  const r = await $.prompt.attachment(listing(LISTING))
  expect(r.text).toContain('- browse\n')
  expect(r.text).not.toContain('Drive a real browser')
})

test('a full store of whole catalogs is cleared: each text is kept once, and every session still finds its own', async ($, on) => {
  const whole = skillsOf(50)
  const seed: Record<string, unknown> = {}
  for (let i = 0; i < 45; i++) seed[`catalog:s${i}`] = whole
  for (let i = 0; i < 300; i++) seed[`plan:p${i}`] = { at: i, recentTools: [] }
  const size = JSON.stringify(seed).length
  const { store } = engine(on, seed, ['terminal'], size)
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  await $.prompt.attachment(listing(LISTING))
  for (let i = 0; i < 500 && !(store.has('plan:now') && store.has('names:now')); i++) await $.prompt.attachment(listing(LISTING)) // the clearing runs beside the turn
  const keys = [...store.keys()]
  expect(keys.filter(k => k.startsWith('catalog:')).length).toBe(0)
  expect(keys.filter(k => k.startsWith('plan:')).length).toBe(121)
  expect(store.has('plan:now')).toBe(true)
  expect((store.get('names:s44') as string[]).length).toBe(50)
  const texts = store.get('texts') as Record<string, { id: string }>
  expect((store.get('names:s44') as string[]).map(id => texts[id]?.id)).toEqual(whole.map(s => s.id))
  expect(JSON.stringify(Object.fromEntries(store)).length < size / 5).toBe(true)
})
