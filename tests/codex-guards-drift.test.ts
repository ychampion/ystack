// codex/plugins/ystack-guards/scripts must be byte for byte antigravity/plugins/ystack-guards/scripts, as in
// devin-guards-drift.test.ts. Edit the Antigravity folder, then copy:
//   for f in lib popular push-guard package-bouncer verify; do cp antigravity/plugins/ystack-guards/scripts/$f.mjs codex/plugins/ystack-guards/scripts/; done
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const src = join(root, 'antigravity', 'plugins', 'ystack-guards', 'scripts')
const plugin = join(root, 'codex', 'plugins', 'ystack-guards')
const read = (...p: string[]) => readFileSync(join(...p), 'utf8').replace(/\r\n/g, '\n')
const shipped = (dir: string) =>
  readdirSync(dir)
    .filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'))
    .sort()

describe('the Codex guards are the Antigravity guards', () => {
  test('same script files', () => {
    expect(shipped(join(plugin, 'scripts'))).toEqual(shipped(src))
  })
  for (const f of shipped(src)) {
    test(`${f} is identical`, () => {
      expect(read(plugin, 'scripts', f)).toBe(read(src, f))
    })
  }
  test('every hook command runs a shipped script with --host codex', () => {
    const hooks = JSON.parse(read(plugin, 'hooks.json'))
    const commands: string[] = JSON.stringify(hooks).match(/node \\"\$\{PLUGIN_ROOT\}\/scripts\/[a-z-]+\.mjs\\" --host codex/g) ?? []
    expect(commands.length).toBe(4)
    for (const c of commands) expect(shipped(join(plugin, 'scripts'))).toContain(c.match(/scripts\/([a-z-]+\.mjs)/)![1])
  })
})

describe('the Codex marketplace', () => {
  const market = JSON.parse(read(root, '.agents', 'plugins', 'marketplace.json'))
  for (const p of market.plugins) {
    test(`${p.name} points at a plugin of that name, and what it names exists`, () => {
      const dir = join(root, p.source.path)
      const manifest = JSON.parse(read(dir, '.codex-plugin', 'plugin.json'))
      expect(manifest.name).toBe(p.name)
      for (const key of ['skills', 'hooks']) if (manifest[key]) expect(existsSync(join(dir, manifest[key]))).toBe(true)
    })
  }
})
