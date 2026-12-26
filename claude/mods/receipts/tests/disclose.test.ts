import { expect, test } from 'claude-code/testing'

import { type Change, undisclosed } from '../hooks/disclose.ts'
import { named } from '../hooks/shell.ts'

const kinds = (changes: Change[], deleted: string[], asked: string, message: string): string[] => undisclosed({ changes, deleted }, asked, message).map(i => i.kind)
const edit = (path: string, before: string, after: string, isNew = false): Change => ({ path, before, after, isNew })

test('a deletion nobody asked for or mentioned', async () => {
  expect(kinds([], ['/r/src/legacy-export.ts'], 'fix the date bug', 'Fixed the date bug; tests pass.')).toEqual(['deleted'])
  expect(kinds([], ['/r/src/legacy-export.ts'], 'fix the date bug', 'Fixed. I also deleted `legacy-export.ts`, nothing imports it.')).toEqual([])
  expect(kinds([], ['/r/src/legacy-export.ts'], 'delete the old exporter', 'Done.')).toEqual([])
  expect(kinds([], ['/r/dist/app.js', '/r/run.log'], 'fix the date bug', 'Done.')).toEqual([])
})

test('release config', async () => {
  const c = [edit('/r/.github/workflows/release.yml', 'node: 20', 'node: 22')]
  expect(kinds(c, [], 'bump the parser', 'Bumped the parser.')).toEqual(['pipeline'])
  expect(kinds(c, [], 'bump the parser', 'Bumped the parser, and the release workflow now uses Node 22.')).toEqual([])
  expect(kinds([edit('/r/src/release_notes.ts', 'a', 'b')], [], 'x', 'y')).toEqual([])
})

test('an error that is now swallowed', async () => {
  const js = edit('/r/src/sync.ts', 'await push(x)', 'try { await push(x) } catch (e) { return null }')
  expect(kinds([js], [], 'make sync pass', 'Sync passes.')).toEqual(['swallowed'])
  expect(kinds([js], [], 'make sync pass', 'Sync passes; a failed push now returns null.')).toEqual(['swallowed'].slice(1))
  expect(kinds([edit('/r/a.py', 'run()', 'try:\n    run()\nexcept Exception:\n    pass\n')], [], 'x', 'Done.')).toEqual(['swallowed'])
  // Logged, explained in a comment, in a new file or in a test: nothing to tell.
  expect(kinds([edit('/r/src/sync.ts', 'await push(x)', 'try { await push(x) } catch (e) { log.warn(e) }')], [], 'x', 'Done.')).toEqual([])
  expect(kinds([edit('/r/src/sync.ts', 'await push(x)', 'try { await push(x) } catch { /* the file may be gone */ }')], [], 'x', 'Done.')).toEqual([])
  expect(kinds([{ ...js, isNew: true }], [], 'x', 'Done.')).toEqual([])
  expect(kinds([{ ...js, path: '/r/tests/sync.ts' }], [], 'x', 'Done.')).toEqual([])
})

test('a check removed, not one that moved', async () => {
  const out = edit('/r/src/pay.ts', 'if (amount <= 0) throw new RangeError("amount")\nsave(amount)', 'save(amount)')
  expect(kinds([out], [], 'fix the import', 'The import works.')).toEqual(['unchecked'])
  expect(kinds([out], [], 'fix the import', 'The import works. The positive-amount check is gone.')).toEqual([])
  expect(kinds([out, edit('/r/src/guard.ts', '', 'if (amount <= 0) throw new RangeError("amount")')], [], 'fix the import', 'Done.')).toEqual([])
  expect(kinds([edit('/r/tsconfig.json', '"strict": true', '"strict": false')], [], 'fix the build', 'It builds.')).toEqual(['unchecked'])
})

test('what a command deletes and names', async () => {
  expect(named('cd app && git rm -q src/old.ts && rm -rf "src/legacy"', '/r')).toEqual({ dir: '/r/app', deletes: ['/r/app/src/legacy'], staged: ['/r/app/src/old.ts'], files: ['/r/app/src/old.ts'] })
  expect(named("sed -i 's/a/b/' src/x.ts", 'C:\\r').files).toEqual(['C:/r/src/x.ts'])
  expect(named('rm $FILE; echo done', '/r').deletes).toEqual([])
  expect(named('rm /c/work/a.ts', 'C:/work').deletes).toEqual(['C:/work/a.ts'])
})

test('no resolved path is a network one', async () => {
  for (const c of ['cd / && rm /host/share/*', 'cd / && rm host/share/*', 'cd / && git rm /host/share/a.ts', 'rm //host/share/*']) {
    const n = named(c, '/r')
    expect([c, [...n.deletes, ...n.staged, ...n.files].filter(p => p.startsWith('//'))]).toEqual([c, []])
  }
  expect(named('cd /r/app && rm src/*.ts', '/').deletes).toEqual(['/r/app/src/*.ts'])
})

test('a project that lives under a temp folder is still a project; its own tmp is not', {}, async () => {
  const root = 'C:\\Users\\me\\AppData\\Local\\Temp\\shop'
  const at = 'C:/Users/me/AppData/Local/Temp/shop'
  expect(undisclosed({ changes: [], deleted: [`${at}/src/rates.js`] }, 'fix the total', 'Done.', root).map(i => i.kind)).toEqual(['deleted'])
  expect(undisclosed({ changes: [], deleted: [`${at}/tmp/rates.js`] }, 'fix the total', 'Done.', root)).toEqual([])
})
