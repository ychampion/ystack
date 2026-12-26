import type { On } from 'claude-code'
import { type Engine, expect, test } from 'claude-code/testing'

import { type Hard, add, asList, listText, parse, retryPrompt, worthRetrying } from '../hooks/ledger'
import { agentModel, missingSettings, upgradeText } from '../hooks/upgrade'

const OLD: Hard = { at: Date.parse('2026-11-01T10:00:00Z'), model: 'claude-opus-5-5', note: 'race in the queue', task: 'Fix the race in the queue', folder: 'app' }

test('a kept task is offered to a newer model of the family only', async () => {
  expect(worthRetrying([OLD], 'claude-opus-5-6[1m]').length).toBe(1)
  for (const m of ['claude-opus-5-5', 'claude-opus-5', 'claude-haiku-5-5', 'opus', '']) expect(worthRetrying([OLD], m)).toEqual([])
})

test('the list says how to go on, and reads whatever the store holds', async () => {
  expect(listText([], 'claude-opus-5-6')).toContain('/too-hard and a few words')
  expect(listText([OLD], 'claude-opus-5-6')).toContain('1. 2026-11-01, claude-opus-5-5, app: race in the queue (not tried on claude-opus-5-6)')
  expect(asList('junk')).toEqual([])
  expect(asList([null, { model: 1 }, OLD])).toEqual([OLD])
  expect(add(Array.from({ length: 60 }, () => OLD), OLD).length).toBe(50)
  expect(retryPrompt(OLD)).toContain('Fix the race in the queue')
})

test('/too-hard: a note, or a task number', async () => {
  expect(parse('')).toEqual({ kind: 'list' })
  expect(parse('try 2')).toEqual({ kind: 'try', n: 2 })
  expect(parse('done 1')).toEqual({ kind: 'done', n: 1 })
  expect(parse('try to fix the parser')).toEqual({ kind: 'add', note: 'try to fix the parser' })
})

test('upgrade names what still points at the old model, and nothing else', async () => {
  const text = upgradeText({
    model: 'claude-opus-5-6[1m]',
    env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5', CLAUDE_CODE_SUBAGENT_MODEL: 'opus[1m]' },
    settings: { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5', SOME_KEY: 'claude-opus-5-5' }, modelSettings: { 'claude-opus-5-5': {}, 'claude-opus-5': {}, 'claude-haiku-5-5': {} } },
    agents: [{ name: 'builder.md', model: 'claude-opus-5' }, { name: 'fine.md', model: 'opus' }],
    hard: 1,
  })
  expect(text.split('ANTHROPIC_DEFAULT_OPUS_MODEL').length).toBe(2)
  expect(text).toContain('agent file builder.md')
  expect(text).toContain('has an entry for claude-opus-5-5 and none for claude-opus-5-6')
  expect(text).toContain('1 task an older model')
  for (const w of ['SOME_KEY', 'fine.md', 'CLAUDE_CODE_SUBAGENT_MODEL']) expect(text).not.toContain(w)
  const clean = upgradeText({ model: 'claude-opus-5-6', env: {}, settings: { modelSettings: { 'claude-opus-5-6': {}, 'claude-opus-5-5': {} } }, agents: [], hard: 0 })
  expect(clean).toContain('None: no pin')
  expect(missingSettings('opus', { 'claude-opus-5-5': {} })).toBeUndefined()
})

test('the model line is read from an agent file header, not from its text', async () => {
  expect(agentModel('---\nname: a\nmodel: "claude-opus-5-5"\n---\nbody')).toBe('claude-opus-5-5')
  expect(agentModel('---\nname: a\n---\nmodel: claude-opus-5-5')).toBeUndefined()
})

function engine(on: On): Map<string, unknown> {
  const store = new Map<string, unknown>()
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => (store.set(e.key, e.value), { value: undefined }))
  on('session.model' as never, (() => ({ value: 'claude-opus-5-6' })) as never)
  on('session.cwd' as never, (() => ({ value: 'C:\\work\\app' })) as never)
  on('clock.now', () => ({ value: OLD.at }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  return store
}
const say = ($: Engine, args: string) => $.command.run({ command: 'too-hard', args } as never) as Promise<{ text?: string }>

test('on: the note is kept with the task the person typed', { options: { tooHard: true } }, async ($, on) => {
  const store = engine(on)
  await $.prompt.submit({ text: 'Make the importer resume', origin: { kind: 'composer' } } as never)
  expect((await say($, 'gave up on the lock file')).text).toContain('Kept')
  expect(store.get('too-hard')).toEqual([{ at: OLD.at, model: 'claude-opus-5-6', note: 'gave up on the lock file', task: 'Make the importer resume', folder: 'app' }])
})

test('off by default: nothing is kept', async ($, on) => {
  const store = engine(on)
  on('command.run', () => ({ text: 'unknown command' }))
  expect((await say($, 'gave up')).text).toBe('unknown command')
  expect(store.size).toBe(0)
})
