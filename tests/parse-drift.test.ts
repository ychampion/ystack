import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// A mod can't import from another, so undo carries push-guard's shell parser. A fix in one has to reach the other.
test("undo's shell parser is push-guard's", () => {
  const read = (mod: string) => readFileSync(join(import.meta.dir, '..', 'claude', 'mods', mod, 'hooks', 'parse.ts'), 'utf8').replaceAll('\r\n', '\n')
  expect(read('undo')).toBe(read('push-guard'))
})
