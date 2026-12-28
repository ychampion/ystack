// opencode/plugins/ystack-guards/scripts must be byte for byte the files of the same name in
// antigravity/plugins/ystack-guards/scripts. Edit the Antigravity folder, then copy:
//   for f in lib popular push-guard package-bouncer; do cp antigravity/plugins/ystack-guards/scripts/$f.mjs opencode/plugins/ystack-guards/scripts/; done
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const read = (host: string, f: string) => readFileSync(join(root, host, 'plugins', 'ystack-guards', 'scripts', f), 'utf8').replace(/\r\n/g, '\n')

for (const f of ['lib.mjs', 'popular.mjs', 'push-guard.mjs', 'package-bouncer.mjs']) {
  test(`the OpenCode copy of ${f} is identical`, () => {
    expect(read('opencode', f)).toBe(read('antigravity', f))
  })
}
