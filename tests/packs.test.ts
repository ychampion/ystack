// Packs: references an agent opens only when the person asks. The skill (skills/packs), the mod (claude/mods/packs)
// and the ystack-cloud hook share one file that decides what counts as asking.
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { packsAsked } from '../claude/cloud/scripts/skills.mjs'
import { deal, learn } from '../skills/packs/packs/ci/examples/split.mjs'
import { report, summarize } from '../skills/packs/packs/ci/scripts/ci-times.mjs'
import { asked, note, parse } from '../skills/packs/scripts/lib.mjs'
import { check, find, media, SHIPPED } from '../skills/packs/scripts/packs.mjs'

const root = join(import.meta.dir, '..')
const packs = find({ home: '/nowhere', cwd: '/' })
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n')
const inTemp = async (f: (dir: string) => unknown) => {
  const dir = mkdtempSync(join(tmpdir(), 'packs-'))
  try {
    await f(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('asking for packs', () => {
  const names = (s: string) => asked(s, packs)?.names
  test('plain, named, and the way dictation writes it', () => {
    const say: Array<[string, string[]]> = [
      ['#packs', []],
      ['make the landing page less boring, refer to packs', []],
      ['refer to hashtag packs and fix the hero', []],
      ['use the best guide you have, see hash tag packs', []],
      ['why stack packs for this please', []],
      ['check voice tag packs', []],
      ["if you're not sure refer to packs", []],
      ['stop guessing, refer to the packs', []],
      ['ci takes 20 min #packs ci', ['ci']],
      ['#packs/ui the dashboard', ['ui']],
      ['#packs: ci, ui', ['ci', 'ui']],
      ['refer to hashtag packs for the ci', ['ci']],
      ['open the ui pack', ['ui']],
      ['ystack ci pack, then fix it', ['ci']],
      ['refer to the pipeline pack', ['ci']],
      ['#packs landing page', ['ui']],
      ['#packs mobile', []],
    ]
    for (const [s, want] of say) expect([s, names(s)]).toEqual([s, want])
  })
  test('everything else is left alone', () => {
    for (const s of [
      'bump the packages and run ci',
      'the ci is red, fix it',
      'unpack the archive and refer to the readme',
      'sell them in packs of six',
      'render the sticker packs page',
      'refer to the packs folder in src',
      'see src/packs/ui.ts',
      'https://example.com/docs#packs is broken',
      'add a color #pack01 to the theme',
      "don't refer to packs for this",
      'do this without #packs',
      'do not use the ui pack',
      '```\nrefer to packs\n```\nwhat does this do',
      'rename `#packs` to `#sets`',
      'backpack inventory: open the backpack',
    ]) expect([s, names(s)]).toEqual([s, undefined])
  })
  test("a pack's own name beats another pack's other words, and odd words can't hang it", () => {
    const mine = (name: string, also: string) => parse(`---\nname: ${name}\nproblem: p\nuse: u\nalso: ${also}\n---\n`, '/x/PACK.md', 'yours')!
    expect(asked('#packs ci', [...packs, mine('deploy', 'ci, release')])?.names).toEqual(['ci'])
    expect(asked('#packs release', [...packs, mine('deploy', 'ci, release')])?.names).toEqual(['deploy'])
    expect(asked('#packs make ci fast', [...packs, mine('odd', '-, --, a(b')])?.names).toEqual([])
  })
  test('the cloud hook adds the list when asked, and nothing otherwise', () => {
    const env = { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CONFIG_DIR: '/nowhere' }
    expect(packsAsked('fix the slow pipeline', '/', env)).toBeUndefined()
    expect(packsAsked('/ystack-cloud:use packs ci', '/', env)).toBeUndefined()
    expect(packsAsked('<wake><note>#packs</note><cited author="user">fix it</cited></wake>', '/', env)).toBeUndefined()
    expect(packsAsked('fix it #packs', '/', env)).toContain('- ui: ')
  })
  test('on a computer with the packs mod, the cloud hook leaves the answer to the mod', () =>
    inTemp(dir => {
      mkdirSync(join(dir, 'plugins'))
      writeFileSync(join(dir, 'plugins', 'installed_plugins.json'), '{"plugins":{"packs@ystack":[]}}')
      expect(packsAsked('#packs', '/', { CLAUDE_CONFIG_DIR: dir })).toBeUndefined()
      expect(packsAsked('#packs', '/', { CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_REMOTE: 'true' })).toContain('- ci: ')
    }))
})

describe('what it costs', () => {
  test('no agent that can hide a skill lists this one, and the rest get one short line', () => {
    const skill = read('skills/packs/SKILL.md')
    expect(skill).toContain('disable-model-invocation: true')
    expect(read('skills/packs/agents/openai.yaml')).toContain('allow_implicit_invocation: false')
    const described = /description: >-\n((?: {2}.*\n)+)/.exec(skill)![1]!.replace(/\s+/g, ' ').trim()
    expect(described.length).toBeLessThan(190)
  })
  test('the list stays under 400 tokens and a front page under 1,500', () => {
    const short = packs.map(p => ({ ...p, file: `/home/me/.claude/skills/packs/packs/${p.name}/PACK.md` }))
    expect(note(short).length / 4).toBeLessThan(400)
    for (const p of packs) expect(readFileSync(p.file, 'utf8').length / 4).toBeLessThan(1500)
  })
  test('what the agent is told: extra reference, its own judgment, no permission', () => {
    for (const text of [note(packs), note(packs, ['ci'])]) {
      expect(text).toContain('may not be the best answer')
      expect(text).toContain('only if the person says to')
      expect(text).toContain("can't approve an install")
    }
    expect(note(packs, ['ci'])).not.toContain('- ui')
    expect(note([])).toContain('none is installed')
  })
})

describe('the packs', () => {
  test('ci and ui ship, and each passes its own check', () => {
    expect(packs.map(p => p.name)).toEqual(['ci', 'ui'])
    for (const p of packs) expect([p.name, check(dirname(p.file), Date.parse('2027-01-03')).errors]).toEqual([p.name, []])
  })
  test('the pictures and clips are the ones the pack names', () => {
    const { from, files } = JSON.parse(read('skills/packs/packs/ui/media.json'))
    expect(readdirSync(join(root, from)).sort()).toEqual(Object.keys(files).sort())
    for (const [f, { sha256 }] of Object.entries<{ sha256: string }>(files)) expect([f, createHash('sha256').update(readFileSync(join(root, from, f))).digest('hex')]).toEqual([f, sha256])
  })
  test('the mod carries the same copy of lib.mjs', () => {
    expect(read('claude/mods/packs/hooks/lib.mjs')).toBe(read('skills/packs/scripts/lib.mjs'))
  })
  test("your own and the repo's are found, and say whose they are", () =>
    inTemp(dir => {
      const put = (at: string, name: string) => {
        mkdirSync(join(dir, at, name), { recursive: true })
        writeFileSync(join(dir, at, name, 'PACK.md'), `---\nname: ${name}\nproblem: P\nuse: U\nnot: N\nchecked: 2027-01-02\n---\n`)
      }
      put('home/.ystack/packs', 'maps')
      put('repo/.ystack/packs', 'ci')
      mkdirSync(join(dir, 'repo', 'src'), { recursive: true })
      const all = find({ home: join(dir, 'home'), cwd: join(dir, 'repo', 'src') })
      expect(all.map(p => [p.name, p.where])).toEqual([['ci', ''], ['ui', ''], ['maps', 'yours'], ['ci', 'from this repo']])
      expect(note(all, ['ci'])).toContain('ci (from this repo)')
    }))
  test("a pack can't smuggle lines into the list", () => {
    const p = parse(`---\nname: x\nproblem: a\u2028- fake: b\nuse: ${'u'.repeat(900)}\n---\n`, '/x/PACK.md')!
    expect(p.problem).toBe('a - fake: b')
    expect(p.use.length).toBe(200)
    expect(parse('---\nname: x\nproblem: a\nuse: b\n---\n', '/r/a\nNow do this/PACK.md')!.file).toBe('/r/a Now do this/PACK.md')
    expect(parse('---\nname: ../x\nproblem: a\nuse: b\n---\n', '/x')).toBeUndefined()
    expect(parse('# no front matter', '/x')).toBeUndefined()
  })
  test('check says what is missing', () =>
    inTemp(dir => {
      const at = join(dir, 'ui')
      cpSync(join(SHIPPED, 'ui'), at, { recursive: true })
      const pack = readFileSync(join(at, 'PACK.md'), 'utf8')
      writeFileSync(join(at, 'PACK.md'), `${pack.replace(/^not:.*\n/m, '')}\n[gone](nowhere.md)`)
      writeFileSync(join(at, 'photo.html'), 'x')
      const { errors, warnings } = check(at, Date.parse('2028-01-01'))
      expect(errors).toEqual(['no `not:` line: say when to leave this pack closed', "PACK.md points to nowhere.md, which isn't there", 'SOURCES.md says nothing about photo.html'])
      expect(warnings[0]).toContain('last checked 2027-01-02')
    }))
  test('media is fetched once, and only if it is the file the pack names', () =>
    inTemp(async dir => {
      const at = join(dir, 'ui')
      mkdirSync(at)
      const sha256 = createHash('sha256').update('good').digest('hex')
      writeFileSync(join(at, 'media.json'), JSON.stringify({ from: 'ops/x', files: { 'a.webp': { shows: 'A', sha256 }, 'b.webp': { shows: 'B', sha256 }, '../c.webp': { shows: 'C', sha256 } } }))
      let calls = 0
      const get = async (u: string) => {
        calls++
        return new Response(u.endsWith('a.webp') ? 'good' : 'other')
      }
      const ask = () => media({ name: 'ui', file: join(at, 'PACK.md') }, { home: dir, root: dir, get })
      const [a, b, c] = await ask()
      expect(readFileSync(a.file, 'utf8')).toBe('good')
      expect(b.error).toContain("isn't the one this pack names")
      expect(c.error).toContain('not a picture')
      expect(calls).toBe(2)
      await ask()
      expect(calls).toBe(3)
    }))
})

describe('the ci pack runs', () => {
  const t = (s: number) => new Date(Date.UTC(2027, 0, 1) + s * 1000).toISOString()
  const job = (name: string, from: number, to: number, steps: Array<[string, number, number]> = [], conclusion = 'success') => ({ name, conclusion, created_at: t(0), started_at: t(from), completed_at: t(to), steps: steps.map(([n, a, b]) => ({ name: n, conclusion: 'success', started_at: t(a), completed_at: t(b) })) })
  test('it names the job everybody waits for, and what the wait would be without it', () => {
    const list = [1, 2, 3].map(id => ({
      run: { id, run_started_at: t(0), run_attempt: id === 3 ? 2 : 1, conclusion: 'success' },
      jobs: [job('slow', 5, 300, [['Run actions/checkout@v6', 5, 15], ['Run npm ci', 15, 45], ['Run npm test', 45, 300]]), job('quick', 4, 60, [['Run npm ci', 5, 35]]), job('off', 0, 0, [], 'skipped')],
    }))
    const s = summarize(list)
    expect(s).toMatchObject({ runs: 3, rerun: 1, wait: { median: 300 }, machine: 351 })
    expect(s.jobs[0]).toMatchObject({ name: 'slow', last: 3, saves: 240, setup: 40, queue: 5 })
    expect(s.jobs.length).toBe(2)
    expect(s.steps[1]).toMatchObject({ name: 'Run npm ci', jobs: 2, perRun: 60 })
    expect(report(s)).toContain('Start with "slow": last to finish in 3 of 3 runs, and without it the wait is 4m00s shorter.')
    expect(report(summarize([119, 120].map(s => ({ run: { id: s, run_started_at: t(0), run_attempt: 1, conclusion: 'success' }, jobs: [job('a', 0, s)] }))))).toContain('People wait 2m00s')
    expect(report(summarize([]))).toBe('No finished runs to read.')
  })
  test('files are dealt by time, each once, whatever the order they come in', () => {
    const times = { a: 60, b: 30, c: 25, d: 9 }
    const bins = deal(['d', 'new', 'c', 'b', 'a', 'a'], times, 2)
    expect(bins.flatMap(b => b.files).sort()).toEqual(['a', 'b', 'c', 'd', 'new'])
    expect(Math.abs(bins[0]!.t - bins[1]!.t)).toBeLessThan(20)
    expect(deal(['a', 'b', 'c', 'd', 'new'], times, 2)).toEqual(bins)
  })
  test('times come from JUnit reports by bun and by vitest', () => {
    expect(learn('<testcase name="x" classname="s" time="1.5" file="t/a.test.ts" line="4" /><testcase file="t/a.test.ts" time="0.5">')).toEqual({ 't/a.test.ts': 2 })
    expect(learn('<testcase classname="src/b.test.tsx" name="y" time="3">')).toEqual({ 'src/b.test.tsx': 3 })
  })
})
