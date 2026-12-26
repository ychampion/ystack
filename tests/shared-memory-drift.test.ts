// memory-recall and weekly-digest read and write the same memory/.archive/. A mod can't import from another, so each has
// its own copy of these files. If this fails, copy the changed one over the other.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (mod: string, file: string) => readFileSync(join(import.meta.dir, '..', 'claude', 'mods', mod, 'hooks', file), 'utf8')

for (const file of ['archive.ts', 'usage.ts']) {
  test(`${file} is the same in memory-recall and weekly-digest`, () => {
    expect(read('weekly-digest', file)).toBe(read('memory-recall', file))
  })
}
