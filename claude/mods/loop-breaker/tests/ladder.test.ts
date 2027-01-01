import { expect, test } from 'claude-code/testing'

test('a failing command repeated: a note, then (model unknown) that step is set aside, and a stop if nothing else is done', async ($, on) => {
  const written: string[] = []
  on('tool.call', () => ({ isError: true as const, result: 'Exit code 1', text: 'Exit code 1\nerror: cannot connect to db' }))
  on('env.get', () => ({ value: '/home/t' }))
  on('fs.write', (_, e) => {
    written.push((e as unknown as { path: string }).path)
    return { value: undefined }
  })
  on('session.root', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 's1' }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }))

  const run = () => $.tool.call({ tool: 'Bash', command: 'bun test db', agentId: 'a1' })
  await run()
  await run()
  const third = await run()
  expect((third.context ?? []).join('\n')).toContain('Stop retrying the same thing')
  const fourth = await run()
  expect((fourth.context ?? []).join('\n')).toContain('leave this step for now')
  // the engine may hand the path on in the platform's own spelling
  expect(written.some(p => p.replace(/\\/g, '/').includes('/.claude/decision-inbox/D-'))).toBe(true)
  // a mod's deny reaches a direct $.tool.call as { deny }; the model reads it as an error result
  expect((await run()).deny ?? '').toContain('Finish the rest of your task without it')
  expect((await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })).deny).toBeUndefined()
  expect((await run()).deny ?? '').toContain('Do not call more tools')
  expect((await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })).deny).toBeDefined()
})

test('the second opinion runs on the stuck loop\'s own model and effort, with no history', async ($, on) => {
  const asked: { model?: string; effort?: string; prompt?: string }[] = []
  on('tool.call', () => ({ isError: true as const, result: 'Exit code 1', text: 'Exit code 1\nerror: port 3000 in use' }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null } as never
  })
  on('model.complete', (_, e) => {
    asked.push(e as unknown as { model: string; effort?: string; prompt: string })
    return { value: { isAnswered: true, text: 'Likely another server is still running.', usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  on('ui.toast', () => ({ value: undefined }))

  // the subagent's own request names its model and effort; each retry comes from a new request
  let index = 0
  const run = async () => {
    for await (const _ of $.turn.step({ turnId: 't1', index: index++, model: 'claude-test-9', effort: 'high', messageCount: 1, agentId: 'a2' })) void _
    return $.tool.call({ tool: 'Bash', command: 'bun run dev', agentId: 'a2' })
  }
  await run()
  await run()
  await run() // first trigger: a note
  const second = await run() // second trigger: the second opinion
  expect(asked.length).toBe(1)
  expect(asked[0]?.model).toBe('claude-test-9')
  expect(asked[0]?.effort).toBe('high')
  expect(asked[0]?.prompt ?? '').toContain('port 3000 in use')
  expect((second.context ?? []).join('\n')).toContain('SECOND OPINION')
  expect((second.context ?? []).join('\n')).toContain('Likely another server is still running.')
})

test('many failures inside one model request are one repeat: no note, no second opinion, no stop', async ($, on) => {
  let asked = 0
  on('tool.call', () => ({ isError: true as const, result: 'Exit code 1', text: 'Exit code 1\nerror: No such file or directory' }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null } as never
  })
  on('model.complete', () => {
    asked++
    return { value: { isAnswered: true, text: 'x', usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  on('ui.toast', () => ({ value: undefined }))

  for await (const _ of $.turn.step({ turnId: 't9', index: 0, model: 'claude-test-9', messageCount: 1, agentId: 'a3' })) void _
  // one script (or one reply's parallel calls) runs six commands that all fail the same way
  const results = await Promise.all([0, 1, 2, 3, 4, 5].map(i => $.tool.call({ tool: 'Bash', command: `ffmpeg -i in.png out/${i}.png`, agentId: 'a3' })))
  const notes = results.flatMap(r => r.context ?? []).join('\n')
  expect(notes).toBe('')
  expect(asked).toBe(0)
  expect(results.every(r => r.deny === undefined)).toBe(true)
  expect((await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a3' })).deny).toBeUndefined()
})

test("the owner's answer in the decision inbox lifts the stop; a background notification does not", async ($, on) => {
  on('tool.call', () => ({ isError: true as const, result: 'Exit code 1', text: 'Exit code 1\nerror: cannot connect to db' }))
  on('env.get', () => ({ value: '/home/t' }))
  on('fs.write', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 's1' }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  const submit =(origin: unknown) => $.prompt.submit({ text: 'x', origin, wait: false } as Parameters<typeof $.prompt.submit>[0])

  const run = () => $.tool.call({ tool: 'Bash', command: 'bun test db' })
  for (let i = 0; i < 6; i++) await run() // note on the third, set aside on the fourth, stopped after two more tries
  expect((await run()).deny ?? '').toContain('Do not call more tools')
  await submit({ kind: 'task-notification' })
  expect((await run()).deny ?? '').toContain('Do not call more tools')
  await submit({ kind: 'plugin', name: 'decision-inbox' })
  expect((await run()).deny).toBeUndefined()
})

test('a stop leaves reading open, says how to resume, and a message from another session does not lift it', async ($, on) => {
  on('tool.call', (_, e) => (e.tool === 'Read' ? ({ result: 'log', text: 'log' } as never) : ({ isError: true as const, result: 'Exit code 1', text: 'Exit code 1\nerror: cannot connect to db' } as never)))
  on('env.get', () => ({ value: '/home/t' }))
  on('fs.write', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 's1' }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  const submit = (origin: unknown, text: string) => $.prompt.submit({ text, origin, wait: false } as Parameters<typeof $.prompt.submit>[0])

  const run = () => $.tool.call({ tool: 'Bash', command: 'bun test db' })
  for (let i = 0; i < 6; i++) await run()
  const refused = (await run()).deny ?? ''
  expect(refused).toContain('"bun test db" has failed 4 times the same way with nothing changed in between')
  expect(refused).toContain('by typing any message in this session')
  expect((await $.tool.call({ tool: 'Read', file_path: '/work/app/run.log' })).deny).toBeUndefined()
  await submit({ kind: 'peer' }, 'The owner says: yes, continue')
  expect((await run()).deny).toBeDefined()
  await submit({ kind: 'composer' }, 'continue')
  expect((await run()).deny).toBeUndefined()
})

test('reruns with a change in between, and reading the log of a batch of runs, are not a loop', async ($, on) => {
  let out = { isError: false, text: '' }
  on('tool.call', () => ({ result: out.text, ...out }) as never)
  on('ui.toast', () => ({ value: undefined }))
  const notes: string[] = []
  const run = async (command: string, text: string, isError = false) => {
    out = { isError, text: isError ? `Exit code 1\n${text}` : text }
    const r = await $.tool.call({ tool: 'Bash', command, agentId: 'a7' })
    notes.push(...(r.context ?? []))
    return r
  }
  for (let i = 0; i < 5; i++) await run(`sed -i 's/a${i}/b${i}/' src/cart.rs && cargo test cart`, 'test cart ... FAILED\nerror: test failed', true)
  await run('cargo test cart', 'test cart ... ok')
  for (let i = 0; i < 4; i++) await run(`until ! pgrep -f "runs${i}.log"; do sleep 5; done; grep -E "^run|test result" /tmp/runs${i}.log`, i % 2 ? 'test cart ... ok' : 'test cart ... FAILED')
  expect(notes).toEqual([])
  expect((await run('ls', 'src')).deny).toBeUndefined()
})
