import { type TestBody, expect, mock, test } from 'claude-code/testing'

import { checkAuto, checkHook, checkRules, hookCommands, scriptOf } from '../hooks/doctor.ts'
import { removeClean, setAt } from '../hooks/jsonedit.ts'
import { type Extra, EXTRAS, TRIGGERS, isOn, listText, pickIdea, pluginKey } from '../hooks/extras.ts'

const X: Extra = { id: 'security-doc', mod: 'fresh-look', option: 'securityDoc', value: true, title: 't', line: 'Reads SECURITY.md.', cost: 'no extra tokens', status: 'tested' }
const installed = { enabledPlugins: { 'fresh-look@ystack': true } }
const NOW = Date.UTC(2026, 11, 27)

test('an option is found under the name the mod was installed with', () => {
  expect(pluginKey('fresh-look', installed, '')).toBe('fresh-look@ystack')
  expect(pluginKey('fresh-look', { enabledPlugins: { 'fresh-look@ystack': false } }, '')).toBeUndefined()
  expect(pluginKey('verify', {}, 'C:\\m\\pin;C:\\m\\verify')).toBe('verify@inline')
  expect(pluginKey('verify', {}, '/m/pin:/m/verify/')).toBe('verify@inline')
  expect(pluginKey('pin', {}, '/m/pin:/m/verify/')).toBe('pin@inline')
  expect(pluginKey('pin', {}, 'C:/m/pin')).toBe('pin@inline')
  const days = { ...X, value: 21 }
  const withDays = (n: number) => ({ pluginConfigs: { k: { options: { [X.option]: n } } } })
  expect([isOn(days, 'k', withDays(14)), isOn(days, 'k', withDays(0))]).toEqual([true, false])
  expect(isOn(X, 'fresh-look@ystack', { pluginConfigs: { 'fresh-look@ystack': { options: { securityDoc: true } } } })).toBe(true)
  expect(isOn(X, 'fresh-look@ystack', {})).toBe(false)
  expect(listText({}, '', [X])).toContain('needs the fresh-look mod')
})

test('turning an extra on and off leaves the settings as they were', () => {
  const path = ['pluginConfigs', 'fresh-look@ystack', 'options', 'securityDoc']
  for (const s of [{ model: 'opus' }, { model: 'opus', pluginConfigs: { 'verify@ystack': { options: { liveTests: true } } }, theme: 'dark' }, { pluginConfigs: { 'fresh-look@ystack': { options: { keepScope: true } } } }]) {
    const text = `${JSON.stringify(s, null, 2)}\n`
    const on = setAt(text, path, 'true')
    if ('error' in on) throw new Error(on.error)
    expect(on.text).not.toBe(text)
    expect(removeClean(on.text, path)).toBe(text)
  }
})

test('one idea a day, each once, never for what is on or missing', () => {
  const pick = (text: string, said: { id: string; at: number }[] = [], s: Record<string, unknown> = installed) => pickIdea('reply', text, said, NOW, s, '', [X])?.id
  expect(pick('I left it out: a security risk.')).toBe('security-doc')
  expect(pick('All done.')).toBeUndefined()
  expect(pick('I left it out: a security risk.', [{ id: 'other', at: NOW - 1000 }])).toBeUndefined()
  expect(pick('I left it out: a security risk.', [{ id: 'security-doc', at: 0 }])).toBeUndefined()
  expect(pick('I left it out: a security risk.', [], {})).toBeUndefined()
  expect(pick('I left it out: a security risk.', [], { ...installed, pluginConfigs: { 'fresh-look@ystack': { options: { securityDoc: true } } } })).toBeUndefined()
})

test('every idea names an extra that exists', () => {
  if (EXTRAS.length === 0) return
  for (const id of Object.keys(TRIGGERS)) expect([id, EXTRAS.some(x => x.id === id)]).toEqual([id, true])
})

test('doctor: an AGENTS.md that never reaches Claude, or a copy that drifted', () => {
  const agents = [{ path: 'AGENTS.md', text: 'Use bun here.\nRun the tests first.\nNo default exports.' }]
  expect(checkRules([], agents)).toEqual([])
  expect(checkRules([{ path: 'CLAUDE.md', text: '@AGENTS.md\nMore.' }], agents)).toEqual([])
  expect(checkRules([{ path: 'CLAUDE.md', text: agents[0]!.text }], agents)).toEqual([])
  expect(checkRules([{ path: 'CLAUDE.md', text: 'Something else.' }], agents)[0]?.what).toContain('never reads AGENTS.md')
  expect(checkRules([{ path: 'CLAUDE.md', text: 'Use bun here.\nRun the tests first.' }], agents)[0]?.what).toContain('drifted')
})

test('doctor: hooks that never block', () => {
  const [h] = hookCommands([{ path: 's.json', scope: 'user', json: { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'bash "$CLAUDE_PROJECT_DIR"/.claude/check.sh' }] }] } } }])
  expect(scriptOf(h!.command, '/work', '/home/u')).toBe('/work/.claude/check.sh')
  expect(scriptOf('python ~/x/y.py --a', '/work', '/home/u')).toBe('/home/u/x/y.py')
  expect(scriptOf('echo hi', '/work', '/home/u')).toBeUndefined()
  expect(checkHook(h!, 's', null)[0]?.what).toContain("doesn't exist")
  expect(checkHook(h!, 's', 'bun test || exit 1')[0]?.what).toContain('never blocks')
  expect(checkHook(h!, 's', 'bun test || exit 2\nexit 1')).toEqual([])
  expect(checkHook({ ...h!, isStrict: true }, 's', 'exit 1')).toEqual([])
  expect(checkHook({ ...h!, event: 'PostToolUse' }, 's', 'exit 1')).toEqual([])
})

test('doctor: auto mode lists that replace the built-in rules, and blocks nobody reads', () => {
  const auto = (scope: 'user' | 'project', autoMode: unknown) => checkAuto([{ path: 'p', scope, json: { autoMode } }]).map(f => f.what)
  expect(auto('user', { allow: ['$defaults', 'x'] })).toEqual([])
  expect(auto('user', { allow: ['x'], soft_deny: ['$defaults'] })).toHaveLength(1)
  expect(auto('project', { allow: ['$defaults'] })[0]).toContain('ignores it')
})

type $T = Parameters<TestBody>[0]
type OnT = Parameters<TestBody>[1]
const plain = (p: string) => p.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/')
function engine(on: OnT, files: Record<string, string>) {
  const fs = new Map(Object.entries(files))
  const kept = new Map<string, unknown>()
  const toasts: string[] = []
  mock.clock(on, { now: NOW })
  on('store.get', (_, e) => ({ value: kept.get(e.key) }) as never)
  on('store.set', (_, e) => (kept.set(e.key, e.value), { value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/work/site' }) as never)
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }) as never)
  on('fs.exists', (_, e) => ({ value: fs.has(plain(e.path)) }) as never)
  on('fs.read', (_, e) => ({ value: fs.get(plain(e.path)) }) as never)
  on('fs.write', (_, e) => (fs.set(plain(e.path), e.text), { value: undefined }) as never)
  on('ui.toast', (_, e) => (toasts.push((e as unknown as { text: string }).text), { value: undefined }) as never)
  return { fs, kept, toasts }
}
const run = async ($: $T, args: string, kind = 'composer') => ((await $.command.run({ command: 'ystack', args, origin: { kind } } as never)) as { text: string }).text

test('only the person changes extras; turning one on and off leaves the settings as they were', async ($, on) => {
  const x = EXTRAS[0]
  if (x === undefined) return
  const before = `{\n  "model": "opus",\n  "enabledPlugins": { "${x.mod}@ystack": true }\n}\n`
  const { fs } = engine(on, { '/home/u/.claude/settings.json': before })
  expect(await run($, `on ${x.id}`, 'sdk')).toContain('Only you')
  expect(await run($, `on ${x.id}`)).toContain('is on')
  expect(JSON.parse(fs.get('/home/u/.claude/settings.json')!).pluginConfigs[`${x.mod}@ystack`].options[x.option]).toBe(x.value)
  expect(await run($, '')).toContain(`[on ] ${x.id}`)
  await run($, `off ${x.id}`)
  expect(fs.get('/home/u/.claude/settings.json')).toBe(before)
  expect([...fs.keys()].filter(k => k.includes('.bak-')).length).toBeGreaterThan(0)
})

test('the doctor reads the folder, the folders above it and the settings', async ($, on) => {
  engine(on, {
    '/home/u/.claude/settings.json': JSON.stringify({ autoMode: { allow: ['x'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: '/home/u/gone.sh' }] }] } }),
    '/home/u/.claude/AGENTS.md': 'Not a project file.',
    '/work/site/.claude/settings.json': '{ "hooks": ',
    '/work/CLAUDE.md': 'Be brief.',
    '/work/site/AGENTS.md': 'Use bun here.',
  })
  const said = await run($, 'doctor')
  for (const part of ['never reads /work/site/AGENTS.md', 'gone.sh', 'autoMode.allow', 'settings.json is not valid JSON', '4 thing(s)']) expect(said).toContain(part)
})

test('the dev server check is on by default now: its old name says where the setting is', async ($, on) => {
  const { fs } = engine(on, { '/home/u/.claude/settings.json': '{}' })
  for (const w of ['on', 'off']) expect(await run($, `${w} push-guard-dev-server`)).toContain('/config')
  expect(fs.get('/home/u/.claude/settings.json')).toBe('{}')
})
