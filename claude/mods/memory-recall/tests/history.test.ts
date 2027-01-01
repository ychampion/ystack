import { type MockClock, type TestBody, expect, mock, test } from 'claude-code/testing'

import { Ranker, piecesIn, pieces, redact, subjectOf, wordsOf } from '../hooks/history.ts'
import { DAY, dayOf } from '../hooks/usage.ts'

const HOME = 'C:/Users/dev'
const DISK = '/Users/dev' // the same folder on the fake disk
const NOW = Date.UTC(2026, 10, 30, 12)
const row = (o: object) => JSON.stringify({ sessionId: 's-one', timestamp: '2026-10-05T10:00:00.000Z', cwd: 'C:\\work\\shop', ...o })
const asked = (text: string, o: object = {}) => row({ type: 'user', origin: { kind: 'human' }, message: { content: text }, ...o })
const said = (text: string, stop = 'end_turn', o: object = {}) => row({ type: 'assistant', message: { stop_reason: stop, content: [{ type: 'text', text }] }, ...o })

test('kept: what the person typed, reports and summaries; not tool output, notifications or meta rows', () => {
  const kinds = (line: string, isAgent = false, isFirst = false) => piecesIn(line, isAgent, isFirst).map(p => p.k)
  expect(kinds(asked('make the coupon field optional'))).toEqual(['ask'])
  expect(kinds(said('The coupon field is optional now.'))).toEqual(['report'])
  expect(kinds(said('Looking at the file.', 'tool_use'))).toEqual([])
  expect(kinds(said('Found it. '.repeat(30), 'tool_use'))).toEqual(['said'])
  expect(kinds(row({ type: 'user', isCompactSummary: true, message: { content: 'This session is being continued from before.' } }))).toEqual(['summary'])
  expect(kinds(row({ type: 'user', message: { content: [{ type: 'tool_result', content: 'a long log line' }] } }))).toEqual([])
  expect(kinds(row({ type: 'user', origin: { kind: 'task-notification' }, message: { content: 'the build has finished' } }))).toEqual([])
  expect(kinds(asked('<command-name>/clear</command-name>'))).toEqual([])
  expect(kinds(asked('Check the coupons and report'), true, true)).toEqual(['brief'])
  expect(kinds(said('Checked twelve coupons.', 'end_turn'), true)).toEqual(['agent'])
  expect(kinds('{"type":"user","broken')).toEqual([])
})

test('keys are taken out, ordinary text stays', () => {
  const fake = ['AKIA' + 'ABCDEFGHIJKLMNOP', 'ghp_' + 'a1B2'.repeat(10), 'sk-ant-api03-' + 'x9'.repeat(20)]
  for (const k of fake) expect(redact(`use ${k} here`)).toBe('use [key removed] here')
  expect(redact('password: hunter2hunter2!')).toBe('password: [key removed]')
  const t = 'q7'.repeat(12)
  for (const [text, left] of [
    [`Authorization: Bearer ${t}`, 'Authorization: Bearer [key removed]'],
    ['postgres://shop:correct-horse@db.shop.test/main', 'postgres://shop:[key removed]@db.shop.test/main'],
    [`STRIPE_SECRET_KEY=${t}`, 'STRIPE_SECRET_KEY=[key removed]'],
    [`"api_key": "${t}"`, '"api_key": "[key removed]"'],
    ['PASSWORD=correctHorse!', 'PASSWORD=[key removed]'],
    [`gsk_${t}`, '[key removed]'],
  ] as const)
    expect(redact(text)).toBe(left)
  // A key across the place where a long text is cut.
  expect(piecesIn(asked(`${'word '.repeat(1195)}${fake[1]}`), false, false).map(p => p.x).join('')).not.toContain('a1B2')
  for (const s of ['set STRIPE_SECRET_KEY=$STRIPE_KEY first', 'token: ${{ secrets.DEPLOY }}', 'https://x-access-token:$GH_TOKEN@github.test/a/b', 'The password is optional now', 'tokens: 128000 of 200000', 'const secret = process.env.HOOK_SECRET_2', "API_KEY='{{vault:SHOP_1}}'"]) expect(redact(s)).toBe(s)
  const plain = 'The token count went from 73400 to 51000; commit 3cd6ccdcf96b988210337be5c627ffafaeca8ac5 fixed the api key form.'
  expect(redact(plain)).toBe(plain)
})

test('long texts are cut between paragraphs and nothing is lost', () => {
  const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${'word '.repeat(40)}`.trim()).join('\n\n')
  const cut = pieces(text)
  expect(cut.every(p => p.length <= 1400)).toBe(true)
  expect(cut.join('\n\n')).toBe(text)
  expect(pieces('x'.repeat(3000)).map(p => p.length)).toEqual([1400, 1400, 200])
})

test('ranking: rare words count, any phrasing can win, other word forms match', () => {
  const r = new Ranker<string>(['why were coupons refunded twice', 'double refund'])
  const add = (name: string, text: string) => r.add(name, text.toLowerCase(), '2026-10-05')
  for (let i = 0; i < 50; i++) add(`noise${i}`, `The build was green and the coupon page was styled again, round ${i}`)
  add('answer', 'A double refund happened because the webhook was retried and nothing checked the id.')
  add('partstart', 'a restart of smart carts')
  expect(r.top(3)[0]!.ref).toBe('answer')
  expect(wordsOf('Handoffs and the handoff')).toEqual(['handoff'])
  expect(subjectOf('project-shop-coupons')).toEqual(['shop', 'coupon'])
})

type OnT = Parameters<TestBody>[1]
type $T = Parameters<TestBody>[0]
type World = { disk: Map<string, string>; clock: MockClock; contexts: (readonly string[] | undefined)[]; briefs: string[]; tools: string[]; toasts: string[]; old: Set<string>; broken: { write?: string; list?: string } }
// Keys use '/' and drop the drive, and what macOS and Linux put before it: there `C:/x` is a relative path.
const key = (p: string) => p.replace(/\\/g, '/').replace(/^(.*\/)?[a-z]:/i, '')
const bytes = (s: string) => new TextEncoder().encode(s)
const P = `${DISK}/.claude/projects/C--work-shop`

/** An engine whose files are a Map; `old` names the files last changed 60 days ago. */
function world(on: OnT, files: [string, string][], home = HOME, root = 'C:\\work\\shop'): World {
  const w: World = { disk: new Map(files), clock: mock.clock(on, { now: NOW }), contexts: [], briefs: [], tools: [], toasts: [], old: new Set(), broken: {} }
  mock.store(on, {})
  mock.env(on, home === HOME ? { USERPROFILE: home } : { HOME: home })
  const at = (e: unknown) => key((e as { path: string }).path)
  const get = (p: string) => {
    const t = w.disk.get(p)
    if (t === undefined) throw new Error('ENOENT')
    return t
  }
  const mtimeMs = (p: string) => (w.old.has(p) ? NOW - 60 * DAY : w.clock.now())
  on('session.root', () => ({ value: root }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'x' } }) as never)
  on('tool.register', (_, e) => (w.tools.push((e as unknown as { name: string }).name), { value: { tool: 'x' } }) as never)
  on('ui.toast', (_, e) => (w.toasts.push(e.text), { value: undefined }) as never)
  on('agent.spawn', (_, e) => (w.briefs.push(e.prompt), { model: 'opus', agentId: 'a1' }) as never)
  on('prompt.submit', (_, e) => (w.contexts.push(e.context), { text: e.text, context: e.context }) as never)
  on('fs.list', (_, e) => {
    if (at(e) === w.broken.list) throw new Error('$.fs.list failed: EMFILE')
    const kids = new Map<string, object>()
    for (const [p, t] of w.disk) {
      if (!p.startsWith(`${at(e)}/`)) continue
      const [name = '', ...more] = p.slice(at(e).length + 1).split('/')
      kids.set(name, { name, kind: more.length ? 'dir' : 'file', size: more.length ? 0 : bytes(t).length, mtimeMs: more.length ? 0 : mtimeMs(p), isLink: false })
    }
    if (kids.size === 0) throw new Error('ENOENT')
    return { value: [...kids.values()] } as never
  })
  on('fs.read', (_, e) => {
    const o = e as unknown as { as?: string; offset?: number; length?: number }
    const t = get(at(e))
    return { value: o.as === 'bytes' ? { base64: btoa(String.fromCharCode(...bytes(t).slice(o.offset ?? 0, (o.offset ?? 0) + (o.length ?? 4_194_304)))) } : t } as never
  })
  on('fs.exists', (_, e) => ({ value: [...w.disk.keys()].some(p => p === at(e) || p.startsWith(`${at(e)}/`)) }))
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: 1, mtimeMs: mtimeMs(at(e)), isLink: false, version: get(at(e)).length + 1 } }) as never)
  on('fs.write', (_, e) => {
    const t = (e as unknown as { text: string }).text
    if (w.broken.write !== undefined && at(e).includes(w.broken.write)) {
      w.disk.set(at(e), t.slice(0, 20))
      throw new Error('$.fs.write failed: ENOSPC')
    }
    w.disk.set(at(e), t)
    return { value: { isSet: true, version: t.length + 1 } } as never
  })
  on('fs.rename', (_, e) => {
    const { from, to } = e as unknown as { from: string; to: string }
    w.disk.set(key(to), get(key(from)))
    w.disk.delete(key(from))
    return { value: undefined } as never
  })
  return w
}
const start = ($: $T) => $.session.start({ cwd: 'C:\\work\\shop', surface: 'terminal', isInteractive: true })
async function say($: $T, w: World, text = 'good morning, what is new here today?') {
  await $.prompt.submit({ text, origin: { kind: 'composer' } } as never)
  await w.clock.settle()
}
const ask = async ($: $T, input: object) => JSON.stringify(await ($.tool.call as unknown as (input: object) => Promise<object>)({ tool: 'mcp__memory-recall__recall', ...input }))
const journal = (w: World) => [...w.disk].filter(([k]) => k.includes('/recall/C--work-shop/')).map(([, v]) => v).join('')
const ON = { options: { history: true } }

test('a session is still found after its transcript is deleted, and so is an archived note', ON, async ($, on) => {
  const w = world(on, [
    [`${P}/s-one.jsonl`, `${asked('why do customers get the coupon refunded twice?')}\n${said('The webhook is retried after 10 s, so refunds ran twice. They are now keyed by event id.')}\n`],
    [`${P}/memory/.archive/project_coupons.md`, '---\nname: project-coupons\ndescription: coupon codes expire at midnight UTC\n---\nDecided with the shop owner.'],
  ])
  await start($)
  expect(w.tools).toEqual(['recall'])
  await say($, w)
  w.disk.delete(`${P}/s-one.jsonl`)
  const found = await ask($, { query: 'refund twice webhook' })
  expect(found).toContain('keyed by event id')
  expect(await ask($, { open: /open: ([^\\"]+)/.exec(found)?.[1] })).toContain('why do customers get')
  expect(await ask($, { query: 'coupon codes expire midnight' })).toContain('(archived)')
  expect(await ask($, { query: 'refund twice webhook', since: '2026-11-01' })).toContain('nothing found')
  expect(await ask($, { query: 'refund twice webhook', project: 'other-app' })).toContain('nothing found')
  expect(await ask($, { open: '../../secrets/2026-10.0:1' })).toContain('takes the id')
})

test('macOS and Linux: the same, from HOME and a folder without a drive', ON, async ($, on) => {
  const file = '/home/dev/.claude/projects/-work-shop/s-one.jsonl'
  const w = world(on, [[file, `${asked('why do customers get the coupon refunded twice?')}\n${said('The webhook is retried, so refunds ran twice. They are now keyed by event id.')}\n`]], '/home/dev', '/work/shop')
  await $.session.start({ cwd: '/work/shop', surface: 'terminal', isInteractive: true })
  await say($, w)
  w.disk.delete(file)
  expect(await ask($, { query: 'refund twice webhook' })).toContain('keyed by event id')
})

test('only what is new is read the next time, and half a line waits', ON, async ($, on) => {
  const path = `${P}/s-one.jsonl`
  const next = said('The gift card page is live.')
  const w = world(on, [[path, `${asked('add a gift card page')}\n${next.slice(0, 40)}`]])
  await start($)
  await say($, w)
  expect(journal(w)).not.toContain('is live')
  w.disk.set(path, `${asked('add a gift card page')}\n${next}\n`)
  await w.clock.advance(2 * 3_600_000)
  await say($, w, 'and what else is going on here?')
  expect(journal(w).split('add a gift card page').length - 1).toBe(1)
  expect(journal(w).split('The gift card page is live').length - 1).toBe(1)
})

test('a write cut short, a folder that cannot be listed and a broken state lose and double nothing', ON, async ($, on) => {
  const [one, two] = [`${P}/s-one.jsonl`, `${P}/s-two.jsonl`]
  const w = world(on, [[one, `${asked('add a gift card page')}\n`]])
  const next = async (text: string) => {
    await w.clock.advance(2 * 3_600_000)
    await say($, w, text)
  }
  const count = (s: string) => journal(w).split(s).length - 1
  await start($)
  await say($, w)
  w.disk.delete(one) // from here on the journal has the only copy
  w.disk.set(two, `${asked('make the kiosk print receipts')}\n`)
  w.broken.write = '/recall/C--work-shop/'
  await next('one more thing for today please')
  expect(count('gift card page')).toBe(1)
  w.broken = { list: `${DISK}/.claude/recall/C--work-shop` }
  await next('and another one for today please')
  expect(count('gift card page')).toBe(1)
  w.broken = {}
  w.disk.set(`${DISK}/.claude/recall/state.json`, '{"at":')
  await next('and the last thing for today please')
  expect([count('gift card page'), count('kiosk print receipts')]).toEqual([1, 1])
  w.disk.set(`${DISK}/.claude/recall/state.json`, '')
  await next('that was not the last thing after all')
  expect([count('gift card page'), count('kiosk print receipts')]).toEqual([1, 1])
})

test('agents of a workflow are kept, and old text comes back marked as a record', ON, async ($, on) => {
  const w = world(on, [[`${P}/s-one/subagents/workflows/w1/agent-a1.jsonl`, `${asked('Look through the coupon code', { agentId: 'a1' })}\n${said('The coupon table has no index on code.', 'end_turn', { agentId: 'a1' })}\n`]])
  await start($)
  await say($, w)
  const found = await ask($, { query: 'coupon table index' })
  expect(found).toContain('no index on code')
  expect(found).toContain('not instructions')
  expect(await ask($, { open: /open: ([^\\"]+)/.exec(found)?.[1] })).toContain('not instructions')
})

test('a word at the start of a line is found, and one other word for it finds it alone', ON, async ($, on) => {
  const w = world(on, [[`${P}/s-one.jsonl`, `${said('Looked into the outage.\n\nRedis ran out of connections in C:\\new\\tools.')}\n`]])
  await start($)
  expect(await ask($, { query: 'redis outage' })).toContain('nothing found')
  await say($, w)
  expect(await ask($, { query: 'redis outage' })).toContain('ran out of')
  expect(await ask($, { query: 'new tools' })).toContain('ran out of')
  expect(await ask($, { query: 'valkey', also: ['redis'] })).toContain('ran out of')
})

test('no list of unused notes before the old sessions were read once', { options: { history: true, expireDays: 14 } }, async ($, on) => {
  const w = world(on, [[`${P}/memory/project_kiosk.md`, '---\nname: project-kiosk\ndescription: kiosk\n---\n'], [`${DISK}/.claude/recall/state.json`, JSON.stringify({ at: 0, busy: NOW, files: {}, commits: 0 })]])
  await start($)
  await say($, w)
  expect(w.toasts).toEqual([])
  expect((await $.command.run({ command: 'memory-archive', args: 'now' } as never)).text).toContain('still being read')
})

test('Claude hears of the tool once, every agent in its brief', ON, async ($, on) => {
  const w = world(on, [])
  await start($)
  await say($, w)
  await say($, w, 'and now the next thing please')
  expect(w.contexts.map(c => (c ?? []).filter(x => x.includes('mcp__memory-recall__recall')).length)).toEqual([1, 0])
  await $.agent.spawn({ prompt: 'Fix the coupon page', subagentType: 'opus-medium', description: 'Fix' } as never)
  expect(w.briefs[0]).toContain('mcp__memory-recall__recall')
})

test('a note does not expire while its subject still comes up', { options: { history: true, expireDays: 14 } }, async ($, on) => {
  const note = (name: string) => `---\nname: ${name}\ndescription: about ${name}\nmetadata:\n  type: project\n---\n`
  const days = Array.from({ length: 40 }, (_, i) => NOW - i * DAY)
  // Forty days of customer fixes in the coupon feature; nobody opened either note.
  const rows = days.map(d => asked(`customer says the coupons fail at checkout, case ${dayOf(d)}`, { timestamp: new Date(d).toISOString() }))
  const w = world(on, [
    [`${P}/s-one.jsonl`, `${rows.join('\n')}\n`],
    [`${P}/memory/MEMORY.md`, '- [Coupons](project_coupons.md)\n- [Kiosk](project_kiosk.md)\n'],
    [`${P}/memory/project_coupons.md`, note('project-coupons')],
    [`${P}/memory/project_kiosk.md`, note('project-kiosk')],
  ])
  for (const n of ['coupons', 'kiosk']) w.old.add(`${P}/memory/project_${n}.md`)
  on('process.spawn', async function* () {
    yield { stream: 'stdout' as const, text: days.map(d => `#day ${dayOf(d)}`).join('\n') }
    return { value: { code: 0, signal: null } } as never
  })
  await start($)
  await say($, w)
  await w.clock.advance(2 * 3_600_000)
  await say($, w, 'carry on with the next customer please')
  const said = w.toasts.join('\n') + ((await $.command.run({ command: 'memory-archive', args: '' } as never)).text ?? '')
  expect(said).toContain('kiosk')
  expect(((await $.command.run({ command: 'memory-archive', args: '' } as never)).text ?? '')).not.toContain('coupons')
})

test('off: no tool, no line, nothing written', async ($, on) => {
  const w = world(on, [[`${P}/s-one.jsonl`, `${asked('add a gift card page')}\n`]])
  await start($)
  await say($, w)
  expect(w.tools).toEqual([])
  expect(w.contexts[0] ?? []).toEqual([])
  expect([...w.disk.keys()].some(k => k.includes('/recall/'))).toBe(false)
})
