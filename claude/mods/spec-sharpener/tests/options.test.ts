import { expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { NOTES_NOTE, ONE_BY_ONE_NOTE, SHARPEN_NOTE, isBuild } from '../hooks/sharpen.ts'

function world(on: On): (readonly string[])[] {
  const seen: (readonly string[])[] = []
  on('store.get' as never, (() => ({ value: undefined })) as never)
  on('prompt.submit', (_, e) => (seen.push(e.context ?? []), { text: e.text }) as never)
  on('session.compact', (_, e) => ({ messages: e.messages }) as never)
  return seen
}
const ask = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } } as never)
const OPEN = 'build a landing page for acme'
const SPECCED = 'Build the CLI. DONE means `acme --help` lists 3 commands.'

test('a build with a full spec still counts as a build; a small fix does not', async () => {
  expect(isBuild(SPECCED)).toBe(true)
  expect(isBuild('build it as planned, no questions: the dashboard app')).toBe(true)
  for (const t of ['fix the typo in the landing page', '/review-panel', 'why is the page slow?']) expect([t, isBuild(t)]).toEqual([t, false])
})

test('off by default: the same single note as before', async ($, on) => {
  const seen = world(on)
  await ask($, OPEN)
  await ask($, SPECCED)
  expect(seen).toEqual([[SHARPEN_NOTE], []])
})

test('one question at a time, and the notes line once per conversation', { options: { oneByOne: true, notes: true } }, async ($, on) => {
  const seen = world(on)
  await ask($, OPEN)
  await ask($, SPECCED)
  await $.session.compact({ messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  await ask($, SPECCED)
  await ask($, 'fix the typo in the landing page')
  expect(seen).toEqual([[ONE_BY_ONE_NOTE, NOTES_NOTE], [], [NOTES_NOTE], []])
})

test('claude -p gets the notes line and no question', { options: { oneByOne: true, notes: true } }, async ($, on) => {
  const seen = world(on)
  await $.prompt.submit({ text: OPEN, origin: { kind: 'sdk' } } as never)
  expect(seen).toEqual([[NOTES_NOTE]])
})
