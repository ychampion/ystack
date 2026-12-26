import { expect, test } from 'claude-code/testing'

import { readCommand } from '../hooks/danger.ts'

const bash = (c: string) => readCommand(c, 'bash')

test('commands that only read take no snapshot', async () => {
  for (const c of [
    'git status && git diff --stat',
    'ls -la src | head -5',
    'rg "rm -rf" docs 2>/dev/null',
    'cat a.txt 2>&1 | grep x > /dev/null',
    'find . -name "*.ts" -newer x',
    'git commit -m "remove the > sign" && git push',
    'echo "rm -rf /"',
    'git stash list',
    'git clean -nd',
    'cd /x && pwd',
    "sed -n '1,5p' a.txt",
  ])
    expect([c, bash(c).isChanging]).toEqual([c, false])
})

test('commands that may write take one, even unknown ones', async () => {
  for (const c of ['bun run build', 'echo hi > a.txt', 'cat x >> y', 'sed -i s/a/b/ f', 'git pull', 'git rebase main', 'python gen.py', 'tee out.txt', 'find . -exec touch {} +', 'mkdir x']) {
    expect([c, bash(c).isChanging]).toEqual([c, true])
    expect([c, bash(c).threats.length]).toEqual([c, 0])
  }
})

test('destructive commands name their folder and paths', async () => {
  expect(bash('cd app && rm -rf dist "old files" -- -x').threats).toEqual([{ cwd: 'app', paths: ['dist', 'old files', '-x'], ignored: 'named' }])
  expect(bash('sudo mv a b').threats).toEqual([{ paths: ['a', 'b'], ignored: 'named' }])
  expect(bash('git reset --hard HEAD~1').threats).toEqual([{ paths: [], ignored: 'none' }])
  expect(bash('git -C sub checkout -- .').threats).toEqual([{ cwd: 'sub', paths: [], ignored: 'none' }])
  expect(bash('git clean -fdx').threats[0]?.ignored).toBe('all')
  expect(bash('git clean -fd').threats[0]?.ignored).toBe('none')
  expect(bash('git worktree remove ../wt --force').threats).toEqual([{ paths: ['../wt'], ignored: 'named' }])
  expect(bash('find build tmp -name "*.o" -delete').threats).toEqual([{ paths: ['build', 'tmp'], ignored: 'named' }])
  expect(bash('ls *.tmp | xargs rm -f').threats).toHaveLength(1)
  expect(bash('rsync -a --delete src/ out/').threats[0]?.paths).toEqual(['out/'])
  expect(bash('rm -rf "$DIR"').threats).toEqual([{ paths: [], ignored: 'named' }])
  expect(readCommand('Remove-Item -Recurse -Force .\\out, .\\tmp', 'powershell').threats[0]?.paths.filter(Boolean)).toEqual(['.\\out', '.\\tmp'])
})

test('reset without --hard, and text that only mentions a removal, are not threats', async () => {
  expect(bash('git reset HEAD a.txt').threats).toEqual([])
  expect(bash("git commit -m 'rm -rf old code'").threats).toEqual([])
  expect(bash('grep -rn "git clean -fdx" .').threats).toEqual([])
})
