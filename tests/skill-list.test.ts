// Claude Code's short skill list: nine with a description, the rest by name only, and nothing of the person's touched.
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LISTED, plan, run } from '../claude/tools/skill-list.mjs'
import { MERGED } from '../claude/tools/build-cloud.mjs'

const root = join(import.meta.dir, '..')
const skills = join(root, 'skills')
const installed = readdirSync(skills).filter(n => existsSync(join(skills, n, 'SKILL.md')))
const head = (n: string) => readFileSync(join(skills, n, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n').split('\n---')[0] ?? ''
const hidden = installed.filter(n => /^disable-model-invocation: true$/m.test(head(n)))
const dirs: string[] = []
afterAll(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })))

function home(settings?: string) {
  const claude = mkdtempSync(join(tmpdir(), 'ystack-list-'))
  dirs.push(claude)
  const file = join(claude, 'settings.json')
  if (settings !== undefined) writeFileSync(file, settings, { mode: 0o600 })
  const go = (mode: string, names = installed, dry = false) => run({ claude, skills, mode, backup: join(claude, 'backup'), dry, installed: names })
  return { claude, file, go, overrides: () => JSON.parse(readFileSync(file, 'utf8')).skillOverrides as Record<string, string> | undefined }
}

describe('the skills', () => {
  test('the nine exist and Claude may start them', () => {
    expect(LISTED.length).toBe(9)
    for (const n of LISTED) {
      expect(installed).toContain(n)
      expect(hidden).not.toContain(n)
    }
  })
  test('a merged name sends the person to the skill that holds it, and nothing else calls it', () => {
    for (const n of MERGED) {
      expect(hidden).toContain(n)
      const text = readFileSync(join(skills, n, 'SKILL.md'), 'utf8')
      const links = [...text.matchAll(/\]\((\.\.\/[^)]+)\)/g)].map(m => m[1] ?? '')
      expect(links.length).toBeGreaterThan(0)
      for (const l of links) expect(existsSync(join(skills, n, l))).toBe(true)
    }
    for (const n of installed.filter(x => !MERGED.includes(x))) expect(/"(grilling|diagnosing-bugs)"|use `(grilling|diagnosing-bugs)`/.exec(readFileSync(join(skills, n, 'SKILL.md'), 'utf8'))?.[0]).toBeUndefined()
  })
})

describe('plan', () => {
  const p = (o: object) => plan({ overrides: {}, state: {}, mode: 'keep', installed: ['taste', 'recall', 'retro', 'tdd'], hidden: ['retro'], ...o })
  test('first run: by name only, except the listed and the ones Claude never sees', () => {
    expect(p({}).overrides).toEqual({ recall: 'name-only', tdd: 'name-only' })
  })
  test("the person's own entries stay, also when nine is asked for", () => {
    for (const mode of ['keep', 'nine', 'all', 'remove']) expect(p({ overrides: { recall: 'on', tdd: 'off', mine: 'name-only' }, mode }).overrides).toEqual({ recall: 'on', tdd: 'off', mine: 'name-only' })
  })
  test('an entry taken out by hand is not put back by an update, only by asking', () => {
    const state = { list: 'nine', mine: ['recall', 'tdd'] }
    expect(p({ overrides: { tdd: 'name-only' }, state }).overrides).toEqual({ tdd: 'name-only' })
    expect(p({ overrides: { tdd: 'name-only' }, state, mode: 'nine' }).overrides).toEqual({ tdd: 'name-only', recall: 'name-only' })
  })
  test('a new skill joins the short list, and one that left ystack or became the person\'s goes', () => {
    const r = p({ overrides: { gone: 'name-only', recall: 'name-only' }, state: { list: 'nine', mine: ['gone', 'recall'] } })
    expect(r.overrides).toEqual({ recall: 'name-only', tdd: 'name-only' })
    expect(r.state.mine).toEqual(['recall', 'tdd'])
  })
  test('all stays all on later updates', () => {
    const r = p({ overrides: { recall: 'name-only', tdd: 'user-invocable-only' }, state: { list: 'nine', mine: ['recall', 'tdd'] }, mode: 'all' })
    expect(r).toEqual({ overrides: { tdd: 'user-invocable-only' }, state: { list: 'all', mine: [] } })
    expect(p({ ...r }).overrides).toEqual({ tdd: 'user-invocable-only' })
  })
})

describe('the settings file', () => {
  test('says what it did once, keeps the rest of the file, its indent and its permissions, and keeps a copy', () => {
    const before = '{\n\t"model": "opus",\n\t"env": { "A": "é" },\n\t"skillOverrides": { "recall": "on" }\n}\n'
    const h = home(before)
    const said = h.go('keep')
    expect(said).toContain('10 ystack skills with their description')
    expect(said).toContain('--list all')
    const text = readFileSync(h.file, 'utf8')
    expect(text.startsWith('{\n\t"model": "opus",\n\t"env"')).toBe(true)
    expect(JSON.parse(text).env).toEqual({ A: 'é' })
    expect(h.overrides()?.recall).toBe('on')
    expect(Object.values(h.overrides() ?? {}).filter(v => v === 'name-only').length).toBe(installed.length - hidden.length - 10)
    if (process.platform !== 'win32') expect(statSync(h.file).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(h.claude, 'backup', 'claude', 'settings.json'), 'utf8')).toBe(before)
    expect(h.go('keep')).toBe('')
    expect(h.go('all')).toContain('--list nine')
    expect(h.overrides()).toEqual({ recall: 'on' })
    expect(h.go('keep')).toBe('')
  })
  test('uninstall leaves no trace when there was no settings file, and only its own gone otherwise', () => {
    const none = home()
    none.go('keep')
    expect(none.overrides()?.recall).toBe('name-only')
    none.go('remove', [])
    expect(readdirSync(none.claude)).toEqual([])
    const some = home('{"a":1}')
    some.go('keep')
    some.go('remove', [])
    expect(JSON.parse(readFileSync(some.file, 'utf8'))).toEqual({ a: 1 })
  })
  test('a dry run writes nothing', () => {
    const h = home('{}')
    expect(h.go('keep', installed, true)).toContain('would list')
    expect(readdirSync(h.claude)).toEqual(['settings.json'])
    expect(readFileSync(h.file, 'utf8')).toBe('{}')
  })
  test('a file it can\'t read as settings is left as it is', () => {
    for (const bad of ['{ "a": 1, // note\n}', '[]', '{"skillOverrides":[]}']) {
      const h = home(bad)
      expect(() => h.go('keep')).toThrow()
      expect(readFileSync(h.file, 'utf8')).toBe(bad)
    }
  })
  test.skipIf(process.platform === 'win32')('a linked settings file stays a link', () => {
    const h = home()
    const real = join(mkdtempSync(join(tmpdir(), 'ystack-dot-')), 'settings.json')
    dirs.push(join(real, '..'))
    writeFileSync(real, '{}\n')
    symlinkSync(real, h.file)
    h.go('keep')
    expect(JSON.parse(readFileSync(real, 'utf8')).skillOverrides.recall).toBe('name-only')
    expect(readdirSync(join(real, '..'))).toEqual(['settings.json'])
  })
})
