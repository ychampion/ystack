// The plugins that are in, or ready for, Anthropic's plugin directory keep what its review reads: a page long enough
// with three examples, a licence, an icon, links that work, and no file over its limits.
// The rules: https://claude.com/docs/plugins/pre-submission-checklist
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const REPO = 'https://github.com/ychampion/ystack'
const LISTED = [
  ...['push-guard', 'test-guard', 'slop-guard', 'package-bouncer', 'verify', 'output-diet', 'loop-breaker', 'spec-sharpener', 'brief-linter', 'undo'].map(m => `claude/mods/${m}`),
  'claude/cloud',
]
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]))

for (const dir of LISTED) {
  describe(dir, () => {
    const manifest = JSON.parse(readFileSync(join(root, dir, '.claude-plugin', 'plugin.json'), 'utf8'))
    const readme = readFileSync(join(root, dir, 'README.md'), 'utf8').replace(/\r\n/g, '\n')
    test('manifest', () => {
      expect(manifest.license).toBe('MIT')
      for (const key of ['documentationUrl', 'privacyPolicyUrl']) {
        const url: string = manifest[key]
        expect(url.startsWith(`${REPO}/blob/main/`)).toBe(true)
        expect(existsSync(join(root, url.slice(`${REPO}/blob/main/`.length)))).toBe(true)
      }
      expect(manifest.supportUrl).toBe(`${REPO}/issues`)
    })
    test('icon: a square PNG of 512 to 2048 px', () => {
      const png = readFileSync(join(root, dir, manifest.icon))
      expect(png.subarray(1, 4).toString()).toBe('PNG')
      const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)]
      expect(w).toBe(h)
      expect(w >= 512 && w <= 2048).toBe(true)
    })
    test('page: 40 words, three examples, and where to ask', () => {
      expect(readme.replace(/```[\s\S]*?```/g, '').split(/\s+/).length).toBeGreaterThan(40)
      const examples = readme.match(/\n## Examples\n\n((?:- .+\n)+)/)?.[1] ?? ''
      expect(examples.trim().split('\n').length).toBeGreaterThanOrEqual(3)
      expect(readme).toContain(`${REPO}/blob/main/PRIVACY.md`)
    })
    test('files: 512 at most, each under 256 KiB', () => {
      const all = files(join(root, dir)).filter(f => !f.includes('node_modules') && !/[\\/]\.claude-plugin[\\/]types[\\/]/.test(f))
      expect(all.length).toBeLessThanOrEqual(512)
      for (const f of all) expect([f, statSync(f).size < 256 * 1024]).toEqual([f, true])
    })
  })
}
