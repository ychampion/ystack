// claude/cloud (the ystack-cloud plugin) is generated: skills from skills/, guards from
// antigravity/plugins/ystack-guards/scripts, the skill finder from claude/tools/cloud. After changing any of them,
// run: node claude/tools/build-cloud.mjs
import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { differences, SCRIPTS, SKILLS } from '../claude/tools/build-cloud.mjs'
import { advise, handle, indexText, LIBRARY, typed } from '../claude/cloud/scripts/skills.mjs'
import { TRIGGERS } from '../claude/cloud/scripts/triggers.mjs'

const root = join(import.meta.dir, '..')
const cloud = join(root, 'claude', 'cloud')

describe('ystack-cloud', () => {
  test('matches its sources', () => {
    expect(differences(root)).toEqual([])
  })
  test('the marketplace lists it', () => {
    const m = JSON.parse(readFileSync(join(root, '.claude-plugin', 'marketplace.json'), 'utf8'))
    expect(m.plugins.find((p: { name: string }) => p.name === 'ystack-cloud')?.source).toBe('./claude/cloud')
  })
  test('ships scripted hooks only: a mod (hooks module) may not load in a cloud session', () => {
    const h = JSON.parse(readFileSync(join(cloud, 'hooks', 'hooks.json'), 'utf8'))
    expect(h.modules).toBeUndefined()
    const commands = [...JSON.stringify(h).matchAll(/scripts\/([a-z-]+)\.mjs\\" --host claude/g)].map(m => m[1])
    expect(commands.length).toBe(4)
    for (const c of commands) {
      expect(SCRIPTS).toContain(c)
      expect(existsSync(join(cloud, 'scripts', `${c}.mjs`))).toBe(true)
    }
  })
  test('no skill is listed to Claude: they sit in library/, and the one command is for people only', () => {
    expect(readdirSync(join(cloud, 'skills'))).toEqual(['use'])
    expect(readFileSync(join(cloud, 'skills', 'use', 'SKILL.md'), 'utf8')).toContain('disable-model-invocation: true')
    for (const s of SKILLS) expect(existsSync(join(cloud, 'library', s, 'SKILL.md'))).toBe(true)
  })
  test('the README names every skill', () => {
    const readme = readFileSync(join(cloud, 'README.md'), 'utf8')
    for (const s of SKILLS) expect(readme).toContain(`\`${s}\``)
  })
})

describe('finding a skill', () => {
  const fresh = { index: false, named: [] as string[] }
  const flaky = 'test_webhook_retry went red again on main, i hit rerun and its green. third time this week'
  const vague = 'users keep emailing that they get billed after cancelling and nobody has looked into it properly yet, take this one'

  test('a small edit, a yes and a slash command add nothing', () => {
    for (const p of ['rename usr to user in that function', 'ok thanks, go on', '/ystack-cloud:use tdd build the whole rate limiter with a queue behind it please']) expect(advise(p, fresh).text).toBeUndefined()
  })
  test('clear wording names the skill once', () => {
    const a = advise(flaky, fresh)
    expect(a.text).toContain('library/flaky-test/SKILL.md')
    expect(advise(flaky, a.state).text).toBeUndefined()
  })
  test('other real work shows the index once, then nothing', () => {
    const a = advise(vague, fresh)
    expect(a.state.index).toBe(true)
    expect(advise(flaky, a.state).text).toBeUndefined()
  })
  test('skills the person already has listed are left out', () => {
    expect(advise(flaky, fresh, ['flaky-test']).text ?? '').not.toContain('library/flaky-test')
    expect(advise(vague, fresh, Object.keys(TRIGGERS)).text).toBeUndefined()
  })
  test("only the person's words count in a wrapped message", () => {
    expect(typed(`<wake><cited author="user">fix it</cited><note>${flaky}</note></wake>`).trim()).toBe('fix it')
    expect(typed(`<wake><event>${flaky}</event></wake>`)).toBe('')
    expect(typed(`<system-reminder>${flaky}</system-reminder>hi`).trim()).toBe('hi')
    expect(typed(flaky)).toBe(flaky)
  })
  test('the hook allows reads inside the library only, and forgets the index after a compaction', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ystack-cloud-'))
    const env = { CLAUDE_PLUGIN_DATA: dir, CLAUDE_CONFIG_DIR: dir }
    const read = (file_path: string) => handle({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path } }, env)
    const say = (prompt: string) => handle({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt }, env)
    try {
      expect(read(join(LIBRARY, 'tdd', 'SKILL.md')).hookSpecificOutput?.permissionDecision).toBe('allow')
      expect(read(join(LIBRARY, '..', 'README.md'))).toEqual({})
      expect(read(join(LIBRARY, 'nope.md'))).toEqual({})
      expect(say(vague).hookSpecificOutput?.additionalContext).toContain('Skills you can open')
      expect(say(vague)).toEqual({})
      handle({ hook_event_name: 'SessionStart', source: 'compact', session_id: 's' }, env)
      expect(say(vague).hookSpecificOutput?.additionalContext).toContain('Skills you can open')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('120 written-for-the-test messages: skills found, everyday messages mostly free', () => {
    const set: Array<{ prompt: string; ok: string[] }> = JSON.parse(readFileSync(join(import.meta.dir, 'cloud-prompts.json'), 'utf8'))
    let found = 0
    let free = 0
    for (const { prompt, ok } of set) {
      const a = advise(prompt, fresh)
      if (ok.length > 0 && (a.state.index || a.state.named.some((s: string) => ok.includes(s)))) found++
      if (ok.length === 0 && !a.text) free++
    }
    expect(found).toBeGreaterThanOrEqual(55)
    expect(free).toBeGreaterThanOrEqual(42)
  })
  test('the index stays short', () => {
    expect(indexText(Object.keys(TRIGGERS)).length - LIBRARY.length).toBeLessThan(2700)
  })
})
