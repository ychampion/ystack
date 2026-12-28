// claude/cloud (the ystack-cloud plugin) is generated: skills from skills/, guards from
// antigravity/plugins/ystack-guards/scripts. After changing either, run: node claude/tools/build-cloud.mjs
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { differences, SCRIPTS, SKILLS } from '../claude/tools/build-cloud.mjs'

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
  test('the skill descriptions, sent with every call, stay under 9,000 characters', () => {
    const total = SKILLS.reduce((n, s) => n + readFileSync(join(cloud, 'skills', s, 'SKILL.md'), 'utf8').split('\n---')[0].length, 0)
    expect(total).toBeLessThan(9000)
  })
})
