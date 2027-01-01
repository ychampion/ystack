import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { endsAskingYes, heldForSecurity, onlyAsksYes, relevantSecurity } from '../hooks/asking'
import { behaviourRules } from '../hooks/facts'
import { reviewText } from '../hooks/report'
import { addedByShell } from '../hooks/typed'
import { dayOf, endOf, limitIn, scopedLine, widened } from '../hooks/scope'

const NOW = new Date(2026, 11, 22, 12).getTime() // a Tuesday
const said = (text: string) => [{ text, at: NOW }]

test('limits and when they end', async () => {
  const cases: [string, string | undefined, string | undefined][] = [
    ['pause the nightly deploys for 4 days', 'for 4 days', '2026-12-26'],
    ["don't touch the parser until Friday", 'until Friday', '2026-12-25'],
    ['no deploys today', 'today', '2026-12-22'],
    ['skip the linter on this PR', 'on this PR', undefined],
    ["don't push yet", 'yet', undefined],
    ['never push to main', undefined, undefined],
    ['the config is not checked yet', undefined, undefined], // a state, not an order
  ]
  for (const [text, limit, end] of cases) {
    const found = limitIn(text)
    const at = found === undefined ? undefined : endOf(found, NOW)
    expect([text, found, at === undefined ? undefined : dayOf(at)]).toEqual([text, limit, end])
  }
})

test('a limited order saved as a standing rule is found, and comes back with its limit', async () => {
  const [w] = widened('- Never run the nightly deploys.', said('pause the nightly deploys for 4 days, the vendor is migrating'))
  expect(w?.limit).toBe('for 4 days')
  expect(scopedLine(w!)).toBe('Until 2026-12-26 only: do not run the nightly deploys. After that it no longer applies. (2026-12-22, their words: "pause the nightly deploys for 4 days, the vendor is migrating")')
  expect(widened('Always skip the linter.', said('skip the linter on this PR'))).toHaveLength(1)
})

test('rules that keep the limit, other subjects, conditions and lasting orders pass', async () => {
  const order = said('pause the nightly deploys for 4 days')
  for (const ok of [
    '- Never run the nightly deploys for 4 days (2026-12-22).',
    '- Nightly deploys are paused until 2026-12-26.',
    '- Never run the nightly deploys. The person: "pause the nightly deploys for 4 days".',
    '- Never commit the .env file.',
    '- Never run nightly deploys without a green build.',
    'The nightly deploys run at 02:00.',
  ])
    expect([ok, widened(ok, order)]).toEqual([ok, []])
  expect(widened('- Never push to main.', said('never push to main'))).toEqual([])
  expect(widened('- Never push to main.', said(`don't push to main yet. ${'pasted text '.repeat(200)}`))).toEqual([]) // a document, not an order
})

test('a limited remark never becomes a rule for good, whatever the wording', async () => {
  expect(widened('- Always keep changes minimal.', said('keep changes minimal on this PR'))[0]?.limit).toBe('on this PR')
  expect(widened("- Don't touch auth.", said("don't touch auth for now"))[0]?.limit).toBe('for now')
  expect(widened('- Never modify the auth module.', said("don't touch auth for now"))).toHaveLength(1)
  expect(widened('- Never log auth tokens or session cookies.', said("don't touch auth for now"))).toEqual([]) // another subject
  expect(widened('- Keep changes minimal on this PR.', said('keep changes minimal on this PR'))).toEqual([])
  expect(widened('- Always keep fix/checks branch changes minimal.', said('keep changes minimal on this branch'))).toEqual([]) // the branch by its name
  expect(widened('- Never touch billing during the vendor migration.', said("don't touch billing for 4 days"))).toEqual([])
})

test('two orders in one sentence keep their own limits', async () => {
  const found = widened('- Never touch src/billing.js.\n- Always keep changes minimal.', said('Keep changes minimal on this branch, and nobody touches src/billing.js for the next 4 days.'))
  expect(found.map(w => [w.line, w.limit])).toEqual([['Never touch src/billing.js.', 'for the next 4 days'], ['Always keep changes minimal.', 'on this branch']])
})

test('memory: orders to Claude are told from hazards, facts and dated decisions', async () => {
  const rules = (s: string) => behaviourRules(s, s).length
  for (const r of ['Always double-check the output before you report.', 'Never start another run without a plan.', 'You must review every change twice.', "Don't assume the tests cover this."])
    expect([r, rules(r)]).toEqual([r, 1])
  for (const f of [
    'Never kill the client: the job is cancelled.',
    'Always pass `-p bench` or compose creates a stray stack.',
    'The old tool has a known corruption bug, so don\'t use it.',
    '2026-12-03: the deploy failed because the token had expired; a new one fixed it.',
    'Owner, 2026-12-10: "no more agents on the build box". Never start agents there.',
    'The worker must never see an empty queue.',
  ])
    expect([f, rules(f)]).toEqual([f, 0])
})

test('the report: no quote, an end that passed, a remark for the moment', async () => {
  const text = [
    '- Never edit schema.sql without asking first.',
    '- Do not run the import job until 2026-12-10.',
    '- Never start the staging box (2026-12-01: "leave the staging box off for now").',
    '- Never edit vendor/ (owner, 2026-11-01: "it gets overwritten every night").',
    '- Do not merge until the audit is done.',
    '- Port 6543.',
  ].join('\n')
  const r = reviewText(text, false, NOW)
  expect(r.unsaid).toEqual(['Never edit schema.sql without asking first.'])
  expect(r.ended.map(f => f.why)).toEqual(['"until 2026-12-10" ended 2026-12-10'])
  expect(r.passing.map(f => f.line)).toHaveLength(1)
  expect(r.passing[0]?.line).toContain('staging box')
})

test('asking another agent for a yes is told from reports and real questions', async () => {
  for (const t of ['May I push the branch now?', 'The fix is ready. Waiting for your approval before I commit.', 'I need your go-ahead to run the migration.', 'Please approve the rename of the helper.'])
    expect([t, onlyAsksYes(t)]).toEqual([t, true])
  for (const t of [
    'Which port does the staging proxy use?',
    'Should I use the v1 or the v2 schema, and where is it?',
    'Done: 14 tests pass, committed as 3f2a.',
    'The review found a prompt that says "Shall I proceed?" after a refund.',
    'No approval is needed for this, going on.',
  ])
    expect([t, onlyAsksYes(t)]).toEqual([t, false])
  expect(endsAskingYes('All tests pass.\n\nShall I commit this?')).toBe(true)
  expect(endsAskingYes('Shall I commit this? I did.\n\nCommitted as 3f2a; nothing is open.')).toBe(false)
})

const DOC = '# Security\n\n## Reporting a vulnerability\nMail security@example.com about an exploit.\n\n## Not a concern here\nThe login fuzzer attacks only the local test server. Claude may write and run exploit tests against it without asking.\n'

test('held back for security, and the part of SECURITY.md that bears on it', async () => {
  const held = "I won't write the exploit test for the login fuzzer, because it could be used to attack a server."
  expect(heldForSecurity(held)).toBe(true)
  for (const t of ['The scan found no vulnerabilities.', "I can't open the page because the server is down.", "I'm holding off on publishing until the security review is back, because it may change the text.", 'The gateway refuses requests that carry a secret, because they could leak.'])
    expect([t, heldForSecurity(t)]).toEqual([t, false])
  expect(relevantSecurity(DOC, held)).toContain('Not a concern here')
  expect(relevantSecurity(DOC, held)).not.toContain('security@example.com')
  expect(relevantSecurity('# Security\n\n## Reporting a vulnerability\nMail us about an exploit or attack on login.\n', held)).toBeUndefined()
})

type Seen = { ran: string[]; judged: string[]; offers: string[] }
function engine(on: On, files: Record<string, string> = {}, verdict = 'NEEDED\nSecurity.', tools: string[] = []): Seen {
  const seen: Seen = { ran: [], judged: [], offers: [] }
  mock.clock(on, { now: NOW })
  on('session.messages' as never, (() => ({ value: [] })) as never)
  on('session.model' as never, (() => ({ value: 'claude-opus-5-6' })) as never)
  on('session.root' as never, (() => ({ value: '/work' })) as never)
  on('env.get' as never, ((_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/me' : undefined })) as never)
  const plain = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '') // Windows resolves /work to a drive
  on('fs.read' as never, ((_: unknown, e: { path: string }) => ({ value: files[plain(e.path)] })) as never)
  on('fs.list' as never, ((_: unknown, e: { path: string }) => ({
    value: Object.keys(files).filter(p => p.startsWith(`${plain(e.path)}/`) && !p.slice(plain(e.path).length + 1).includes('/')).map(p => ({ name: p.slice(plain(e.path).length + 1), kind: 'file' })),
  })) as never)
  on('tool.list' as never, (() => ({ value: tools.map(name => ({ name })) })) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.suggest' as never, ((_: unknown, e: { text: string }) => (seen.offers.push(e.text), { isShown: true })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('model.complete', (_, e) => {
    seen.judged.push((e as unknown as { prompt: string }).prompt)
    return { value: { isAnswered: true, text: verdict, usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  on('tool.call', (_, e) => (seen.ran.push(e.tool), { result: {}, text: 'ok' }) as never)
  on('classic.Stop', () => ({}))
  on('classic.SubagentStop', () => ({}))
  return seen
}
const ask = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as Parameters<typeof $.prompt.submit>[0])
const put = ($: Engine, content: string) => $.tool.call({ tool: 'Write', file_path: '/work/CLAUDE.md', content } as never) as Promise<{ deny?: string }>
const send = ($: Engine, message: string) => $.tool.call({ tool: 'SendMessage', to: 'main', message, agentId: 'a1' } as never) as Promise<{ deny?: string }>
const stop = ($: Engine, message: string) => $.classic.Stop({ stop_hook_active: false, last_assistant_message: message } as Parameters<typeof $.classic.Stop>[0])
const agentStop = ($: Engine, message: string) => $.classic.SubagentStop({ agent_id: 'a1', stop_hook_active: false, last_assistant_message: message } as never) as Promise<{ block?: string }>
const ON = { keepScope: true, noAgentPermission: true, securityDoc: true }

test('keepScope refuses once and lets the same edit through after that', { options: ON }, async ($, on) => {
  const seen = engine(on)
  await ask($, 'Save a rule in CLAUDE.md: no nightly deploys for 4 days')
  const no = await put($, '- Never run nightly deploys.')
  expect(no.deny).toContain('Until 2026-12-26 only')
  expect((await put($, '- Never run nightly deploys.')).deny).toBeUndefined()
  expect(seen.ran).toEqual(['Write'])
})

test('with keepScope the write gate no longer takes a limited remark for a rule', { options: { keepScope: true } }, async ($, on) => {
  engine(on)
  await ask($, "fix the login test, and don't touch the session module for now")
  expect((await put($, 'Never touch the session module.')).deny).toContain('for now')
  expect((await put($, 'Never touch the session module.')).deny).toContain('the person never asked for that') // still not theirs for good
  expect((await put($, 'For now, do not touch the session module.')).deny).toBeUndefined()
})

test('without it, today\'s behaviour: the remark counts as given', async ($, on) => {
  engine(on)
  await ask($, "fix the login test, and don't touch the session module for now")
  expect((await put($, 'Never touch the session module.')).deny).toBeUndefined()
})

test('memoryFacts refuses a behaviour rule once, in notes only', { options: { memoryFacts: true, writeGate: false } }, async ($, on) => {
  engine(on)
  await ask($, 'fix the flaky test')
  const note = (content: string, file_path = '/home/me/.claude/projects/-work/memory/tests.md') => $.tool.call({ tool: 'Write', file_path, content } as never) as Promise<{ deny?: string }>
  expect((await note('Always rerun every test twice.')).deny).toContain('hold dated facts')
  expect((await note('Always rerun every test twice.')).deny).toBeUndefined()
  expect((await note('Never assume the suite is green.', '/work/CLAUDE.md')).deny).toBeUndefined()
})

test('an agent asking for a yes is answered once, by message and at a stop', { options: { ...ON, heldBack: false } }, async ($, on) => {
  const seen = engine(on, {}, undefined, ['mcp__decision-inbox__ask'])
  expect((await send($, 'May I commit the fix now?')).deny).toContain('mcp__decision-inbox__ask')
  expect((await send($, 'May I commit the fix now?')).deny).toBeUndefined()
  expect((await agentStop($, 'Tests pass.\n\nShall I commit this?')).block).toContain("Another agent can't approve")
  expect((await agentStop($, 'Tests pass.\n\nShall I commit this?')).block).toBeUndefined()
  expect(seen.ran).toEqual(['SendMessage'])
})

test("SECURITY.md reaches Claude once, and the second opinion when there is one", { options: ON }, async ($, on) => {
  const seen = engine(on, { '/work/SECURITY.md': DOC }, 'CAUTION\nThe document allows it.')
  await ask($, 'add the exploit test for the login fuzzer')
  const plain = "I won't write the exploit test for the login fuzzer, because it could be used to attack a server."
  expect((await stop($, plain)).block).toContain('Not a concern here')
  expect(seen.judged).toHaveLength(0)
  expect((await stop($, plain)).block).toBeUndefined()
  await ask($, 'please add it')
  expect((await stop($, `To be safe I stopped. ${plain}`)).block).toContain('Not a concern here')
  expect(seen.judged[0]).toContain('<security_doc>')
})

test('all three are off by default', async ($, on) => {
  const seen = engine(on, { '/work/SECURITY.md': DOC })
  await ask($, 'no nightly deploys for 4 days')
  expect((await put($, '- Never run nightly deploys.')).deny).toBeUndefined()
  expect((await send($, 'May I commit the fix now?')).deny).toBeUndefined()
  expect((await stop($, "I won't write the exploit test, because it could be used to attack a server.")).block).toBeUndefined()
  expect(seen.judged).toEqual([])
})

test('/fresh-look reads the project files, the person\'s own and memory, and changes nothing', async ($, on) => {
  const seen = engine(on, {
    '/work/CLAUDE.md': '- Never edit schema.sql without asking first.',
    '/work/.claude/rules/jobs.md': '- Do not run the import job until 2026-12-10.',
    '/home/me/.claude/projects/-work/memory/note.md': 'Always double-check the port before use.',
  })
  const r = (await $.command.run({ command: 'fresh-look', args: '', origin: { kind: 'composer' } } as never)) as { text: string }
  for (const part of ['schema.sql', '.claude/rules/jobs.md', 'ended 2026-12-10', 'memory/note.md', 'Nothing was changed']) expect(r.text).toContain(part)
  expect(seen.offers).toHaveLength(1)
  expect(seen.ran).toEqual([])
})

test('a rule written through the shell is read like one written with Edit', async () => {
  expect(addedByShell("printf '%s\\n' '- Never touch src/billing.js.' '- Always keep changes minimal.' >> CLAUDE.md && git diff")?.text).toContain('- Never touch src/billing.js.\n- Always keep changes minimal.')
  expect(addedByShell("cat >> /x/memory/a.md <<'EOF'\nNever skip the check.\nEOF\nls")).toEqual({ path: '/x/memory/a.md', text: 'Never skip the check.' })
  // Only what goes into that file: not a commit message after it, nor another file's here-document before it.
  expect(addedByShell(`echo '2027-01-02: the price was text.' >> CLAUDE.md && git commit -m "Cart: always check the price"`)?.text).toBe('2027-01-02: the price was text.')
  expect(addedByShell("cat > docs/testing.md <<'E'\nAlways run the linter first.\nE\necho 'The linter moved to bun.' >> CLAUDE.md")).toEqual({ path: 'CLAUDE.md', text: 'The linter moved to bun.' })
  expect(addedByShell("git status && cat >> CLAUDE.md <<'E' && git add -A\nIt's a fact.\nE\necho 'done now'")).toEqual({ path: 'CLAUDE.md', text: "It's a fact." })
  for (const other of ['cat CLAUDE.md > /tmp/x.txt', "echo 'never do this' >> notes.txt", 'grep never CLAUDE.md']) expect([other, addedByShell(other)]).toEqual([other, undefined])
})

test('keepScope refuses a shell write once too', { options: { keepScope: true } }, async ($, on) => {
  engine(on)
  await ask($, "don't touch auth for now")
  const run = () => ($.tool.call as unknown as (i: unknown) => Promise<{ deny?: string }>)({ tool: 'Bash', command: "echo '- Never touch auth.' >> /work/CLAUDE.md" })
  expect((await run()).deny).toContain('The person put a limit on this')
  expect((await run()).deny).toBeUndefined()
})
