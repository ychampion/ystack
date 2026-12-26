import { expect, mock, test } from 'claude-code/testing'

import { panelPrompt, parseArgs, writingPrompt } from '../hooks/panel.ts'

test('flags stand anywhere, the rest is the target', async () => {
  expect(parseArgs('main...HEAD --disprove')).toEqual({ target: 'main...HEAD', isDisproving: true, isWriting: false })
  expect(parseArgs('--writing docs/a.md')).toEqual({ target: 'docs/a.md', isDisproving: false, isWriting: true })
  expect(parseArgs('--output=/tmp/x')).toEqual({ target: '--output=/tmp/x', isDisproving: false, isWriting: false })
})

test('without the flag the prompt asks for no agents that reproduce', async () => {
  const plain = panelPrompt('the diff', ['a.ts'], ['x'])
  expect(plain).toContain('verify every finding against the code yourself')
  expect(plain).not.toContain('PROVED')
  const strict = panelPrompt('the diff', ['a.ts'], ['x'], true)
  expect(strict).toContain('PROVED')
  expect(strict).not.toContain('verify every finding against the code yourself')
  expect(writingPrompt(['docs/a.md'])).toContain('UNSUPPORTED')
})

test('--writing needs a document that exists', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000 })
  const prompts: string[] = []
  on('session.root' as never, (() => ({ value: '/work' })) as never)
  on('fs.exists' as never, ((_: unknown, e: { path: string }) => ({ value: /docs[\\/]a\.md$/.test(e.path) })) as never)
  on('prompt.submit', (_, e) => (prompts.push(e.text), { text: e.text }) as never)
  const run = async (args: string) => ((await $.command.run({ command: 'review-panel', args } as never)) as { text: string }).text
  expect(await run('--writing')).toContain('name the document')
  expect(await run('--writing docs/b.md')).toContain('no such file')
  expect(await run('--writing docs/a.md')).toContain('checking the claims')
  await clock.settle()
  expect(prompts).toHaveLength(1)
})
