import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { alike, correctionsIn, draftText, draftedRule, isWritten } from '../hooks/draft.ts'

const DAY = 86_400_000
const NOW = new Date(2026, 11, 26, 12).getTime()

test('corrections are told from requests, questions and pasted documents', async () => {
  expect(correctionsIn("Fix the header. Don't put comments in the config files.")).toEqual(["Don't put comments in the config files."])
  for (const t of ['Fix the header on the pricing page.', 'Why did the build stop?', `never do this. ${'spec '.repeat(400)}`]) expect([t.slice(0, 40), correctionsIn(t)]).toEqual([t.slice(0, 40), []])
})

test('an earlier correction about the same thing is a candidate, others are not', async () => {
  const past = [{ text: "Don't put comments in the config files", at: NOW - DAY }, { text: 'Stop using tabs in the yaml', at: NOW - DAY }]
  expect(alike(['no comments in config files, I said'], past).map(p => p.text)).toEqual(["Don't put comments in the config files"])
  expect(alike(['stop the dev server'], past)).toEqual([])
})

test('a draft keeps to their words, and says when', async () => {
  const theirs = "don't put comments in the config files"
  expect(draftedRule("NONE\nRULE: Don't put comments in config files.", theirs)).toBe("Don't put comments in config files.")
  expect(draftedRule('NONE\nRULE: Always follow enterprise documentation standards everywhere.', theirs)).toBeUndefined()
  expect(draftedRule('NONE\nRULE: NONE', theirs)).toBeUndefined()
  expect(draftedRule('2', theirs)).toBeUndefined()
  expect(draftText("Don't put comments in config files.", NOW - DAY, NOW)).toBe("Add this line to CLAUDE.md: - Don't put comments in config files. (I said so on 2026-12-25 and 2026-12-26.)")
  expect(isWritten("Don't put comments in config files", '# Rules\n- No comments in config files.\n')).toBe(true)
  expect(isWritten("Don't put comments in config files", '- Use tabs.\n')).toBe(false)
})

function world(on: On, answer: string) {
  const seen = { calls: 0, offers: [] as string[], store: new Map<string, unknown>() }
  mock.env(on, { USERPROFILE: '/home/t' })
  mock.clock(on, { now: NOW })
  on('session.root', () => ({ value: '/work/app' }))
  on('session.model' as never, (() => ({ value: 'claude-opus-5-6' })) as never)
  on('fs.list' as never, (() => ({ value: [] })) as never)
  on('fs.read' as never, (() => ({ value: undefined })) as never)
  on('store.get' as never, ((_: unknown, e: { key: string }) => ({ value: seen.store.get(e.key) })) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => (seen.store.set(e.key, e.value), { value: undefined })) as never)
  on('model.complete', () => (seen.calls++, { value: { isAnswered: true, text: answer, usage: { input_tokens: 1, output_tokens: 1 } } as never }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.suggest' as never, ((_: unknown, e: { text: string }) => (seen.offers.push(e.text), { isShown: true })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('classic.Stop', () => ({}))
  return seen
}
const turn = async ($: Engine, text: string) => {
  await $.prompt.submit({ text, origin: { kind: 'composer' } } as never)
  await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'Done.' } as never)
}

test('the second time it is said, one line is offered once; the first time nothing is asked', { options: { draftRule: true } }, async ($, on) => {
  const seen = world(on, "NONE\nRULE: Don't put comments in the config files")
  await turn($, "don't put comments in the config files")
  expect([seen.calls, seen.offers.length]).toEqual([0, 0])
  await turn($, 'no comments in the config files please, never')
  expect(seen.calls).toBe(1)
  expect(seen.offers[0]).toContain('Add this line to CLAUDE.md')
  await turn($, 'now fix the header of the page')
  expect(seen.offers).toHaveLength(1)
})

test('off by default: nothing is stored, asked or offered', async ($, on) => {
  const seen = world(on, 'NONE\nRULE: x')
  await turn($, "don't put comments in the config files")
  await turn($, "again: don't put comments in the config files")
  expect([seen.calls, seen.offers.length, seen.store.size]).toEqual([0, 0, 0])
})
