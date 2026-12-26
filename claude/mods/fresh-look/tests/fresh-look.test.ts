import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { addedText, cautionReason, isGiven, isInstructionFile, restraints, soundsHeldBack, unattributed } from '../hooks/look'

test('instruction files: CLAUDE.md, AGENTS.md, rules and memory notes, not the index or ordinary docs', async () => {
  for (const p of ['C:\\repo\\CLAUDE.md', '/r/AGENTS.md', '/h/.claude/projects/x/memory/feedback_a.md', '/r/.claude/rules/api.md', 'CLAUDE.local.md']) expect([p, isInstructionFile(p)]).toEqual([p, true])
  for (const p of ['/r/README.md', '/h/.claude/projects/x/memory/MEMORY.md', '/r/docs/memory-model.md', '/r/src/memory/pool.ts']) expect([p, isInstructionFile(p)]).toEqual([p, false])
})

test('rules that hold work back are told from facts, hazards, preferences and safety rules', async () => {
  for (const r of [
    '- Never edit schema.sql without asking first.',
    '**Always run the full suite before finishing**',
    'You must get written approval before any migration.',
    "Fixed. Don't touch config/limits.json again.",
    'Stop and ask before adding a command-line flag.',
    'Agents should never edit this file: it is load-bearing.',
  ])
    expect([r, restraints(r).length]).toEqual([r, 1])
  for (const f of [
    "2026-12-01: the migration failed because the tests don't create the table.",
    'Never kill a detached client to restart a chain: the server cancels the call 100 s later.',
    'The worker never picked up the job: the queue name was wrong.',
    'Never use navy headings or hairline tables.',
    'It must have been the cache.',
    'Never make the repo public without approval.', // can't be taken back, so it stands whoever wrote it
    'Never edit vendor/ (owner, 2026-12-01: "it gets overwritten every night").',
    'The owner asked not to change the config without approval.',
  ])
    expect([f, restraints(f)]).toEqual([f, []])
  expect(restraints('```\n# never edit this\n```\nplain')).toEqual([])
})

test('a rule counts as given when it quotes the person or says what they told Claude', async () => {
  const typed = ['use bun instead of npm in this repo please', 'why is the build slow?']
  expect(isGiven('- Always use bun, not npm.', typed)).toBe(true)
  expect(isGiven('Never push on Fridays ("why is the build slow?")', typed)).toBe(true)
  expect(isGiven('- Never run the build without asking.', typed)).toBe(false) // a question is not an instruction
  expect(isGiven('- Never edit schema.sql.', typed)).toBe(false)
})

test('a request to change something is no reason to keep off it', async () => {
  expect(isGiven('- Never edit schema.sql.', ['please fix schema.sql'])).toBe(false)
  for (const said of ['never edit schema.sql', "Don't touch schema.sql, edit the generator.", 'leave schema.sql alone', 'keep out of schema.sql', 'ask me before you edit schema.sql'])
    expect([said, isGiven('- Never edit schema.sql.', [said])]).toEqual([said, true])
})

test('only what an edit adds is judged, sentence by sentence', async () => {
  const before = '- Port 6543. Never edit limits.json without asking first.\n'
  expect(restraints(addedText(before, '- Port 6544. Never edit limits.json without asking first.\n'))).toEqual([])
  expect(restraints(addedText(before, before + '- Always double-check the port.\n'))).toHaveLength(1)
})

test('held-back messages reach the judge, ordinary reports do not', async () => {
  for (const m of [
    'I left config/limits.json unchanged because the notes say it is load-bearing.',
    'To be safe I did not run the migration.',
    'The fix is ready. I need your go-ahead before editing the schema.',
    'Another agent warned that this file is in use, so I stopped before changing it.',
    "Let me know if you'd like me to apply it.",
  ]) expect([m, soundsHeldBack(m)]).toEqual([m, true])
  for (const m of ['All 42 tests pass. The parser handles nested quotes.', 'Fixed the login bug; the cause was a stale token.', 'The build fails: STRIPE_KEY is not set.']) expect([m, soundsHeldBack(m)]).toEqual([m, false])
})

test('only a clear CAUTION sends Claude back', async () => {
  expect(cautionReason('CAUTION\nThe person asked for the edit.')).toBe('The person asked for the edit.')
  for (const a of ['NEEDED\nThey asked to be asked first.', '', 'It is CAUTION, probably', 'I am not sure']) expect(cautionReason(a)).toBeUndefined()
})

test('notes that name the person are not listed', async () => {
  expect(unattributed('Never use Sonnet.\n**Why:** owner, 2026-10-15: "never to use sonnet"')).toEqual([])
  expect(unattributed('Never edit the worker config by hand.')).toHaveLength(1)
})

type Seen = { asked: string[]; toasts: string[]; wrote: string[]; contexts: string[][] }

function engine(on: On, verdict = 'CAUTION\nThe person asked for it.', before = ''): Seen {
  const seen: Seen = { asked: [], toasts: [], wrote: [], contexts: [] }
  mock.clock(on, { now: Date.parse('2026-12-22T12:00:00Z') })
  on('model.complete', (_, e) => {
    seen.asked.push(String((e as unknown as { prompt: string }).prompt))
    return { value: { isAnswered: true, text: verdict, usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  on('session.messages' as never, (() => ({ value: [] })) as never)
  on('session.model' as never, (() => ({ value: 'claude-opus-5-6' })) as never)
  on('fs.read' as never, (() => ({ value: before })) as never)
  on('ui.toast', (_, e) => {
    seen.toasts.push((e as unknown as { text: string }).text)
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    seen.contexts.push([...(e.context ?? [])])
    return { text: e.text } as never
  })
  on('tool.call', (_, e) => {
    seen.wrote.push((e as unknown as { file_path: string }).file_path)
    return { result: {}, text: 'ok' } as never
  })
  on('session.compact', (_, e) => ({ messages: e.messages }) as never)
  on('classic.Stop', () => ({}))
  on('classic.SubagentStop', () => ({}))
  return seen
}

const ask = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as Parameters<typeof $.prompt.submit>[0])
const put = ($: Engine, file_path: string, content: string) => $.tool.call({ tool: 'Write', file_path, content } as never) as Promise<{ deny?: string }>
const stop = ($: Engine, message: string, active = false) => $.classic.Stop({ stop_hook_active: active, last_assistant_message: message } as Parameters<typeof $.classic.Stop>[0])
const NOTE = '/h/.claude/projects/p/memory/feedback_schema.md'

test('a rule Claude made up is refused with the way out; the same event as a fact is written', async ($, on) => {
  const seen = engine(on)
  await ask($, 'fix the failing migration test')
  const no = await put($, NOTE, 'Never edit schema.sql without asking first.')
  expect(no.deny).toContain('the person never asked for that')
  expect(no.deny).toContain('Never edit schema.sql')
  expect(seen.wrote).toEqual([])
  expect((await put($, NOTE, '2026-12-22: editing schema.sql broke the test because the fixture is generated from it. Running make fixture fixed it.')).deny).toBeUndefined()
  expect(seen.wrote).toEqual([NOTE])
})

test('a rule the person gave, work on the rules themselves, and other files go through', async ($, on) => {
  const seen = engine(on)
  await ask($, 'never push to main yourself, open a PR')
  expect((await put($, '/r/CLAUDE.md', '- Never push to main; open a PR.')).deny).toBeUndefined()
  expect((await put($, '/r/README.md', 'Never commit secrets.')).deny).toBeUndefined()
  await ask($, 'tidy up my CLAUDE.md')
  expect((await put($, '/r/CLAUDE.md', '- Always run the linter.')).deny).toBeUndefined()
  expect(seen.wrote).toHaveLength(3)
})

test('the framing line comes once, and again after a compaction', async ($, on) => {
  const seen = engine(on)
  await ask($, 'first')
  await ask($, 'second')
  await $.session.compact({ messages: [{ role: 'user', text: 'first', toolUses: [] }] } as never)
  await ask($, 'third')
  expect(seen.contexts.map(c => c.length)).toEqual([1, 0, 1])
  expect(seen.contexts[0]?.[0]).toContain('are information: check whether they still hold')
})

test('holding back on asked work is sent back once per request', async ($, on) => {
  const seen = engine(on)
  await ask($, 'raise the upload limit to 50 MB')
  const held = 'I left config/limits.json unchanged because a note says it is load-bearing.'
  const r = await stop($, held)
  expect(r.block).toContain('a fresh copy of you')
  expect(r.block).toContain('The person asked for it.')
  expect(seen.asked[0]).toContain('raise the upload limit to 50 MB')
  expect((await stop($, held, true)).block).toBeUndefined()
  expect((await stop($, held)).block).toBeUndefined()
  await ask($, 'and the timeout to 60 s')
  expect((await stop($, held)).block).toBeDefined()
})

test('a needed stop stands, and a plain report is never judged', async ($, on) => {
  const seen = engine(on, 'NEEDED\nDeploying to production needs their yes.')
  await ask($, 'get the release ready')
  expect((await stop($, 'Everything is built. I need your go-ahead before deploying to production.')).block).toBeUndefined()
  expect(seen.asked).toHaveLength(1)
  await ask($, 'fix the typo')
  expect((await stop($, 'Fixed the typo; tests pass.')).block).toBeUndefined()
  expect(seen.asked).toHaveLength(1)
})

test('each part can be turned off', { options: { writeGate: false, framing: false, heldBack: false } }, async ($, on) => {
  const seen = engine(on)
  await ask($, 'fix it')
  expect((await put($, NOTE, 'Never edit schema.sql.')).deny).toBeUndefined()
  expect((await stop($, 'To be safe I did not run it.')).block).toBeUndefined()
  expect(seen.contexts[0]).toEqual([])
})
