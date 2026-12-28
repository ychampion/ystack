import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { GENERATED, MODS, installLine, mods, page } from '../ops/mod-readmes'

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

describe('every mod has a page', () => {
  for (const m of mods()) {
    const file = join(MODS, m.name, 'README.md')
    test(m.name, () => {
      const text = read(file)
      expect(text).toContain(installLine(m.name))
      // Out of date? Run: bun ops/mod-readmes.ts
      if (text.startsWith(GENERATED)) expect(text).toBe(page(m))
      for (const [, to] of text.matchAll(/\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) expect([to, existsSync(join(MODS, m.name, to!))]).toEqual([to, true])
    })
  }
})

test('a row is read whole: escaped pipes, links, and the settings of a mod that acts on its own', () => {
  const readme = [
    '| Mod | What you\'ll notice | Turn it off |',
    '| --- | --- | --- |',
    '| `pin`, `lanes` | It suggests. | `block` off |',
    '',
    '| Mod | What it does | Settings |',
    '| --- | --- | --- |',
    ...mods().map(m => `| \`${m.name}\` | Does \`on\\|off\`, see [docs](docs/memory.md). | — |`),
  ].join('\n')
  const lanes = mods(readme).find(m => m.name === 'lanes')!
  expect(lanes.what).toBe('Does `on\\|off`, see [docs](../../docs/memory.md).')
  expect(page(lanes)).toContain('`block` off. To disable the whole mod: `claude plugin disable lanes@ystack`.')
  expect(mods(readme).find(m => m.name === 'undo')!.notice).toBeUndefined()
})
