import { expect, test, type Engine } from 'claude-code/testing'

import { isVisualRequest } from '../hooks/visual'

const YES = [
  'Make a 3D scene of a lighthouse in a storm',
  'show me how a jet engine works',
  'animate this infographic',
  'visualise the data in rainfall.csv',
  'build me a landing page for the bakery',
  'Create a small game where you steer a paper boat down a gutter',
  'can you draw a diagram of our payment flow',
  'I want an interactive explanation of how tides work',
  'design a poster for the concert',
]
const NO = [
  'fix the typo on the landing page',
  'the dashboard crashes when I open it',
  'write unit tests for the chart component',
  'rename the scene loader',
  'why is the website slow?',
  'make the parser faster',
  'quick rough chart of these numbers please',
  'review the animation PR',
  'add an endpoint for the dashboard',
  'continue',
]

test('asks for things to look at are found', async () => {
  for (const p of YES) expect([p, isVisualRequest(p)]).toEqual([p, true])
})

test('code work, questions and quick drafts are left alone', async () => {
  for (const p of NO) expect([p, isVisualRequest(p)]).toEqual([p, false])
})

const ask = ($: Engine, text: string, kind = 'composer') => $.prompt.submit({ text, origin: { kind }, wait: false } as Parameters<typeof $.prompt.submit>[0])

test('the note comes once, on the first visual request, and again after a compaction', async ($, on) => {
  const contexts: number[] = []
  on('prompt.submit', (_, e) => {
    contexts.push((e.context ?? []).length)
    return { text: e.text } as never
  })
  on('session.compact', (_, e) => ({ messages: e.messages }) as never)
  await ask($, 'fix the login bug')
  await ask($, 'make a 3D scene of a harbour')
  await ask($, 'now animate the boats')
  await $.session.compact({ messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  await ask($, 'animate the gulls too')
  await ask($, 'draw a poster of it', 'peer')
  expect(contexts).toEqual([0, 1, 0, 1, 0])
})

test('off means off', { options: { enabled: false } }, async ($, on) => {
  const contexts: number[] = []
  on('prompt.submit', (_, e) => {
    contexts.push((e.context ?? []).length)
    return { text: e.text } as never
  })
  await ask($, 'make a 3D scene of a harbour')
  expect(contexts).toEqual([0])
})
