// The undo mod against real git: every case runs its snapshot and restore code in a throw-away repository,
// with `$` played by node. The mod's own tests/ covers the hooks; this covers what happens to people's files.
import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { budget, ensureSide, repoAt, type Repo } from '../claude/mods/undo/hooks/git.ts'
import { apply, compare } from '../claude/mods/undo/hooks/restore.ts'
import { KEEP_MS, buildTree, list, prune, take } from '../claude/mods/undo/hooks/snapshot.ts'

setDefaultTimeout(90_000)
const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'undo test ')))
afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

let clockSkew = 0
const engine = (session = 'aaaa-1111') =>
  ({
    clock: { now: async () => Date.now() + clockSkew },
    session: { id: async () => session },
    process: {
      run: async (argv: string[], init: { cwd?: string; env?: Record<string, string>; stdin?: string; timeoutMs?: number } = {}) => {
        const r = spawnSync(argv[0] as string, argv.slice(1), { cwd: init.cwd, env: { ...process.env, ...init.env }, input: init.stdin ?? '', timeout: init.timeoutMs, maxBuffer: 64e6 })
        if (r.error) throw r.error
        return { exitCode: r.status ?? 1, stdout: r.stdout.toString(), stderr: r.stderr.toString(), isStdoutTruncated: false, isStderrTruncated: false }
      },
    },
    fs: {
      read: async (p: string) => fs.readFileSync(p, 'utf8'),
      write: async (p: string, t: string) => (fs.mkdirSync(join(p, '..'), { recursive: true }), fs.writeFileSync(p, t)),
      list: async (p: string) => fs.readdirSync(p, { withFileTypes: true }).map(d => ({ name: d.name, kind: d.isDirectory() ? 'dir' : 'file' })),
      stat: async (p: string) => {
        const l = fs.lstatSync(p)
        const s = l.isSymbolicLink() ? (fs.existsSync(p) ? fs.statSync(p) : l) : l
        return { kind: s.isDirectory() ? 'dir' : s.isFile() ? 'file' : 'other', size: s.size, mtimeMs: s.mtimeMs, isLink: l.isSymbolicLink() }
      },
      copy: async (a: string, b: string) => {
        fs.copyFileSync(a, b)
        const s = fs.statSync(a)
        fs.utimesSync(b, s.atimeMs / 1000, s.mtimeMs / 1000)
      },
      rename: async (a: string, b: string) => fs.renameSync(a, b),
      remove: async (p: string) => (fs.lstatSync(p).isDirectory() ? fs.rmdirSync(p) : fs.unlinkSync(p)),
    },
  }) as never

const $ = engine()
let dir = ''
let n = 0
const sh = (...args: string[]) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'protocol.file.allow=always', ...args], { cwd: dir, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
const put = (p: string, text: string | Buffer) => (fs.mkdirSync(join(dir, p, '..'), { recursive: true }), fs.writeFileSync(join(dir, p), text))
const get = (p: string) => fs.readFileSync(join(dir, p), 'latin1')
const has = (p: string) => fs.existsSync(join(dir, p))
const rm = (p: string) => fs.rmSync(join(dir, p), { recursive: true })
const clock = () => budget($, 60_000)
const repo = async (at = dir) => (await repoAt($, at, await clock())) as Repo
const snap = async (extras: string[] = []) => {
  const s = await take($, await repo(), { clock: await clock(), why: 'test', extras })
  if (!s) throw new Error('no snapshot')
  return s
}
const undo = async (s: Awaited<ReturnType<typeof snap>>, isExact = false, only?: string) => apply($, await repo(), s, { clock: await clock(), isExact, ...(only ? { only } : {}) })
/** Everything of the project's own git state that a snapshot must not change. */
const gitState = () => [sh('status', '--porcelain=v2', '--branch'), sh('for-each-ref'), sh('stash', 'list'), sh('ls-files', '-s'), fs.existsSync(join(dir, '.git/logs/HEAD')) ? get('.git/logs/HEAD') : ''].join('\n--\n')

const make = (commit = true) => {
  dir = join(root, `repo ${++n}`)
  fs.mkdirSync(dir)
  sh('init', '-q', '-b', 'main')
  sh('config', 'core.autocrlf', 'false')
  if (!commit) return
  put('a.txt', 'one\n')
  put('src/b.txt', 'two\n')
  put('.gitignore', '*.log\nsecret/\n')
  sh('add', '-A')
  sh('commit', '-qm', 'init')
}
beforeEach(() => {
  clockSkew = 0
  make()
})

describe('undo on real repositories', () => {
  test('brings back changed, deleted and untracked files, and leaves the git state alone', async () => {
    put('a.txt', 'staged\n')
    sh('add', 'a.txt')
    put('a.txt', 'staged, then edited\n')
    put('new/untracked.txt', 'never committed\n')
    const before = gitState()
    const s = await snap()
    expect(gitState()).toBe(before)
    rm('src')
    rm('new')
    put('a.txt', 'broken')
    put('made-since.txt', 'later')
    const r = await undo(s)
    expect(r.restored.sort()).toEqual(['a.txt', 'new/untracked.txt', 'src/b.txt'])
    expect(get('a.txt')).toBe('staged, then edited\n')
    expect(get('new/untracked.txt')).toBe('never committed\n')
    expect(get('src/b.txt')).toBe('two\n')
    expect(r.added).toEqual(['made-since.txt'])
    expect(has('made-since.txt')).toBe(true)
    rm('made-since.txt')
    expect(gitState()).toBe(before)
    expect(sh('log', '--all', '--oneline').trim().split('\n')).toHaveLength(1)
  })

  test('undoing the undo works, and --exact removes files made since with their empty folders', async () => {
    const s = await snap()
    put('gen/deep/x.ts', 'generated')
    put('a.txt', 'two')
    const r = await undo(s, true)
    expect(has('gen')).toBe(false)
    expect(get('a.txt')).toBe('one\n')
    await undo(r.saved)
    expect(get('gen/deep/x.ts')).toBe('generated')
    expect(get('a.txt')).toBe('two')
  })

  test('one path only', async () => {
    const s = await snap()
    put('a.txt', 'x')
    put('src/b.txt', 'y')
    await undo(s, false, 'src')
    expect(get('a.txt')).toBe('x')
    expect(get('src/b.txt')).toBe('two\n')
  })

  test('no commits yet, and no index yet', async () => {
    make(false)
    put('first.txt', 'draft')
    const s = await snap()
    rm('first.txt')
    await undo(s)
    expect(get('first.txt')).toBe('draft')
  })

  for (const [name, config] of [['autocrlf=true', 'true'], ['autocrlf=input', 'input']] as const)
    test(`line endings come back byte for byte with ${name}`, async () => {
      sh('config', 'core.autocrlf', config)
      sh('config', 'core.safecrlf', 'true')
      put('.gitattributes', 'forced.txt text eol=lf\nbin.dat -text\n')
      const files = { 'crlf.txt': 'a\r\nb\r\n', 'lf.txt': 'a\nb\n', 'mixed.txt': 'a\r\nb\nc\r\n', 'forced.txt': 'x\r\ny\r\n', 'bin.dat': '\x00\xff\r\n\n\r' }
      for (const [f, t] of Object.entries(files)) put(f, Buffer.from(t, 'latin1'))
      const s = await snap()
      for (const f of Object.keys(files)) rm(f)
      put('crlf.txt', 'replaced\n')
      const r = await undo(s)
      expect(r.left).toEqual([])
      for (const [f, t] of Object.entries(files)) expect(get(f)).toBe(t)
      expect((await compare($, await repo(), s, await clock())).changes).toEqual([])
    })

  test('a CRLF file that is committed after the snapshot does not show as changed', async () => {
    sh('config', 'core.autocrlf', 'true')
    put('w.txt', 'a\r\nb\r\n')
    const s = await snap()
    sh('add', '-A')
    sh('commit', '-qm', 'w')
    expect((await compare($, await repo(), s, await clock())).changes).toEqual([])
  })

  test('a clean filter (as LFS uses) does not change what is saved', async () => {
    sh('config', 'filter.up.clean', "tr 'a-z' 'A-Z'")
    sh('config', 'filter.up.smudge', "tr 'A-Z' 'a-z'")
    put('.gitattributes', '*.up filter=up\n')
    put('x.up', 'Mixed Case\n')
    const s = await snap()
    rm('x.up')
    await undo(s)
    expect(get('x.up')).toBe('Mixed Case\n')
  })

  test('spaces, quotes, brackets and non-ASCII names', async () => {
    const names = ['with space.txt', 'ünïcödé/日本語.txt', '[id]/page (1).tsx', "it's.txt", '-dash.txt', ...(process.platform === 'win32' ? [] : ['quo"te.txt', 'new\nline.txt', '"start.txt', ':(top)x', 'star*.txt'])]
    for (const f of names) put(f, f)
    const s = await snap()
    for (const f of names) rm(f)
    const r = await undo(s)
    expect(r.restored.sort()).toEqual([...names].sort())
    for (const f of names) expect(fs.readFileSync(join(dir, f), 'utf8')).toBe(f)
  })

  test.skipIf(process.platform === 'win32')('file modes and symbolic links; a link is put back as a link, never written through', async () => {
    put('run.sh', '#!/bin/sh\n')
    fs.chmodSync(join(dir, 'run.sh'), 0o755)
    fs.symlinkSync('a.txt', join(dir, 'link'))
    fs.symlinkSync('nowhere', join(dir, 'dangling'))
    const s = await snap()
    rm('run.sh')
    fs.unlinkSync(join(dir, 'link'))
    fs.unlinkSync(join(dir, 'dangling'))
    // The folder src becomes a link to somewhere else: the restore must not write into that place.
    const outside = fs.mkdtempSync(join(root, 'outside'))
    fs.writeFileSync(join(outside, 'b.txt'), 'not yours')
    rm('src')
    fs.symlinkSync(outside, join(dir, 'src'))
    const r = await undo(s)
    expect(r.left).toEqual([])
    expect(fs.statSync(join(dir, 'run.sh')).mode & 0o111).toBe(0o111)
    expect(fs.readlinkSync(join(dir, 'link'))).toBe('a.txt')
    expect(fs.readlinkSync(join(dir, 'dangling'))).toBe('nowhere')
    expect(fs.readFileSync(join(outside, 'b.txt'), 'utf8')).toBe('not yours')
    expect(fs.lstatSync(join(dir, 'src')).isSymbolicLink()).toBe(false)
    expect(get('src/b.txt')).toBe('two\n')
    // Only the mode changed.
    const again = await snap()
    fs.chmodSync(join(dir, 'run.sh'), 0o644)
    await undo(again)
    expect(fs.statSync(join(dir, 'run.sh')).mode & 0o111).toBe(0o111)
  })

  test('ignored files are taken when named, and an ignored file changed since is saved before it is overwritten', async () => {
    put('secret/key.txt', 'v1')
    put('debug.log', 'log')
    const plain = await snap()
    const named = await snap(['secret/key.txt'])
    put('secret/key.txt', 'v2')
    const r = await undo(named)
    expect(get('secret/key.txt')).toBe('v1')
    await undo(r.saved)
    expect(get('secret/key.txt')).toBe('v2')
    // The one without it neither deletes nor lists it.
    const c = await compare($, await repo(), plain, await clock())
    expect(c.changes).toEqual([])
  })

  test('a file that became ignored after the snapshot is saved before it is overwritten', async () => {
    put('notes.md', 'v1')
    const s = await snap()
    put('.gitignore', '*.log\nsecret/\nnotes.md\n')
    put('notes.md', 'v2, seen by no snapshot')
    const r = await undo(s)
    expect(get('notes.md')).toBe('v1')
    await undo(r.saved, false, 'notes.md')
    expect(get('notes.md')).toBe('v2, seen by no snapshot')
  })

  test('a folder where the file was is left alone, and said so', async () => {
    const s = await snap()
    rm('a.txt')
    put('a.txt/inner.log', 'ignored content')
    const r = await undo(s)
    expect(get('a.txt/inner.log')).toBe('ignored content')
    expect(r.left).toEqual([{ path: 'a.txt', why: 'a folder stands in its place now' }])
  })

  test('a file where the folder was is saved, then replaced', async () => {
    const s = await snap()
    rm('src')
    put('src', 'now a file')
    const r = await undo(s)
    expect(get('src/b.txt')).toBe('two\n')
    expect((await list($, await repo(), await clock()))[0]?.ref).toBe(r.saved.ref)
  })

  test('a merge conflict in progress survives, and its files come back', async () => {
    sh('checkout', '-qb', 'other')
    put('a.txt', 'theirs\n')
    sh('commit', '-qam', 'theirs')
    sh('checkout', '-q', 'main')
    put('a.txt', 'ours\n')
    sh('commit', '-qam', 'ours')
    expect(() => sh('merge', 'other')).toThrow()
    const text = get('a.txt')
    const before = gitState()
    const s = await snap()
    expect(gitState()).toBe(before)
    put('a.txt', 'lost')
    await undo(s)
    expect(get('a.txt')).toBe(text)
    expect(sh('ls-files', '-u').trim().split('\n')).toHaveLength(3)
  })

  test('worktrees: each has its own snapshots, and they outlive the worktree', async () => {
    const main = dir
    const wt = join(root, `wt-${n}`)
    sh('worktree', 'add', '-q', wt)
    dir = wt
    put('only-here.txt', 'work')
    const s = await snap()
    expect(s.meta.top).toBe(fs.realpathSync(wt).replace(/\\/g, '/'))
    dir = main
    sh('worktree', 'remove', '--force', wt)
    sh('worktree', 'add', '-q', '--force', wt)
    dir = wt
    await undo(s)
    expect(get('only-here.txt')).toBe('work')
  })

  test('submodules and nested repositories are named, not touched', async () => {
    const lib = join(root, `lib ${n}`)
    fs.mkdirSync(lib)
    const main = dir
    dir = lib
    sh('init', '-q', '-b', 'main')
    put('l.txt', '1')
    sh('add', '-A')
    sh('commit', '-qm', 'l1')
    dir = main
    sh('submodule', 'add', '-q', lib, 'lib')
    sh('commit', '-qm', 'lib')
    fs.mkdirSync(join(dir, 'nested'))
    dir = join(main, 'nested')
    sh('init', '-q', '-b', 'main')
    put('n.txt', 'n')
    sh('add', '-A')
    sh('commit', '-qm', 'n')
    dir = main
    const s = await snap()
    expect(s.meta.skipped.map(x => x.path)).toEqual(['nested/'])
    dir = join(main, 'lib')
    put('l.txt', '2')
    sh('commit', '-qam', 'l2')
    dir = main
    put('a.txt', 'x')
    const r = await undo(s, true)
    expect(get('lib/l.txt')).toBe('2')
    expect(get('nested/n.txt')).toBe('n')
    expect(get('a.txt')).toBe('one\n')
    expect(r.left.map(x => x.path)).toEqual(['lib'])
  })

  test('a big file is left out by name and never deleted or overwritten', async () => {
    put('big.bin', Buffer.alloc(21 * 1024 * 1024, 1))
    const s = await snap()
    expect(s.meta.skipped.map(x => x.path)).toEqual(['big.bin'])
    const r = await undo(s, true)
    expect(has('big.bin')).toBe(true)
    expect(r.removed).toEqual([])
    // A small file that grew too big to save first is not overwritten either.
    put('a.txt', Buffer.alloc(21 * 1024 * 1024, 2))
    const r2 = await undo(s)
    expect(fs.statSync(join(dir, 'a.txt')).size).toBe(21 * 1024 * 1024)
    expect(r2.left.map(x => x.path)).toContain('a.txt')
  })

  test('an edit of the same size right after a commit is not missed', async () => {
    for (let i = 0; i < 5; i++) {
      put('a.txt', `v${i}\n`)
      sh('commit', '-qam', `v${i}`)
      put('a.txt', `w${i}\n`)
      const s = await snap()
      put('a.txt', 'gone')
      await undo(s)
      expect(get('a.txt')).toBe(`w${i}\n`)
    }
  })

  test('two sessions at once get different snapshots; the same state again makes none', async () => {
    const r = await repo()
    const both = await Promise.all(['s-one', 's-two'].map(async id => take(engine(id), r, { clock: await clock(), why: id })))
    expect(new Set(both.map(s => s?.ref)).size).toBe(2)
    expect(await take($, r, { clock: await clock(), why: 'again', last: both[0]?.tree ?? '' })).toBeUndefined()
    expect(await list($, r, await clock())).toHaveLength(2)
  })

  test('an interrupted snapshot leaves no snapshot, no lock in the project, and is tidied up', async () => {
    const r = await repo()
    await snap()
    put('a.txt', 'x')
    fs.writeFileSync(join(r.side, 'index-dead-1'), 'half')
    fs.writeFileSync(join(r.side, 'index-dead-1.lock'), 'half')
    await expect(take($, r, { clock: { left: async () => 0 }, why: 'late' })).rejects.toThrow()
    expect(await list($, r, await clock())).toHaveLength(1)
    expect(fs.existsSync(join(r.gitDir, 'index.lock'))).toBe(false)
    clockSkew = 2 * 3600_000
    await prune($, r, await clock())
    expect(fs.readdirSync(r.side).filter(f => f.startsWith('index-'))).toEqual([])
    expect(await list($, r, await clock())).toHaveLength(1)
  })

  test('snapshots go after 7 days, with what only they held', async () => {
    const r = await repo()
    put('once.txt', 'only in the snapshot')
    await snap()
    clockSkew = KEEP_MS + 60_000
    put('later.txt', 'l')
    const young = await snap()
    expect(await prune($, r, await clock())).toBe(1)
    expect((await list($, r, await clock())).map(s => s.ref)).toEqual([young.ref])
    rm('later.txt')
    await undo(young)
    expect(get('later.txt')).toBe('l')
  })

  test('the project is never written to: its objects stay as they were, and push --mirror sends no snapshot', async () => {
    const count = () => sh('count-objects', '-v')
    const before = count()
    put('private.txt', 'untracked secret')
    await snap()
    expect(count()).toBe(before)
    const bare = join(root, `mirror ${n}.git`)
    spawnSync('git', ['init', '-q', '--bare', bare])
    sh('push', '-q', '--mirror', bare)
    expect(spawnSync('git', ['for-each-ref'], { cwd: bare, encoding: 'utf8' }).stdout).not.toContain('ystack')
  })

  test('filters named in the config never run, whatever they are called, and neither do hooks or fsmonitor', async () => {
    const ran = join(root, `ran-${n}`)
    const cmd = `sh -c "echo x >> '${ran.replace(/\\/g, '/')}'; cat"`
    put('.gitattributes', '*.lfs filter=lfs\n*.odd filter=o.d_d\n*.p filter=proc\n')
    put('a.odd', 'odd v1\n')
    put('b.p', 'proc v1\n')
    sh('add', '-A')
    sh('commit', '-qm', 'filtered')
    for (const name of ['o.d_d', 'spa ced.=x', 'proc']) {
      sh('config', `filter.${name}.clean`, cmd)
      sh('config', `filter.${name}.smudge`, cmd)
      sh('config', `filter.${name}.required`, 'true')
    }
    sh('config', 'filter.proc.process', cmd)
    sh('config', 'core.fsmonitor', cmd)
    for (const h of ['post-index-change', 'post-checkout']) {
      put(`.git/hooks/${h}`, `#!/bin/sh\necho hook >> '${ran.replace(/\\/g, '/')}'\n`)
      fs.chmodSync(join(dir, '.git/hooks', h), 0o755)
    }
    put('a.odd', 'odd v2\n') // same size, so git has to read it
    put('new.odd', 'new\n')
    const s = await snap()
    rm('a.odd')
    rm('new.odd')
    rm('b.p')
    const r = await undo(s)
    await prune($, await repo(), await clock())
    expect(r.left).toEqual([])
    expect([get('a.odd'), get('new.odd'), get('b.p')]).toEqual(['odd v2\n', 'new\n', 'proc v1\n'])
    expect(fs.existsSync(ran)).toBe(false)
  })

  test('LFS files come back byte for byte without running git-lfs', async () => {
    const body = Buffer.from('\x00\x01real content\r\n\xff', 'latin1')
    const id = new Bun.CryptoHasher('sha256').update(body).digest('hex')
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${id}\nsize ${body.length}\n`
    // As git-lfs leaves things: the pointer in git, the content in the store and on disk.
    put('.gitattributes', '*.psd filter=lfs diff=lfs merge=lfs -text\n')
    put('kept.psd', pointer)
    put('lost.psd', pointer.replace(id, 'f'.repeat(64)))
    sh('add', '.gitattributes')
    for (const f of ['kept.psd', 'lost.psd']) sh('update-index', '--add', '--cacheinfo', `100644,${sh('hash-object', '-w', '--no-filters', f).trim()},${f}`)
    sh('commit', '-qm', 'lfs')
    put(`.git/lfs/objects/${id.slice(0, 2)}/${id.slice(2, 4)}/${id}`, body)
    const s = await snap()
    rm('kept.psd')
    rm('lost.psd')
    const r = await undo(s)
    expect(fs.readFileSync(join(dir, 'kept.psd')).equals(body)).toBe(true)
    expect(r.left.map(x => x.path)).toEqual(['lost.psd'])
    // Its content on disk against the pointer in the snapshot is no change; an edit is, and comes back.
    expect((await compare($, await repo(), s, await clock())).changes.map(c => c.path)).toEqual([])
    put('kept.psd', 'edited')
    const edited = await snap()
    fs.writeFileSync(join(dir, 'kept.psd'), body)
    await undo(edited)
    expect(get('kept.psd')).toBe('edited')
    await undo(s)
    expect(fs.readFileSync(join(dir, 'kept.psd')).equals(body)).toBe(true)
  })

  test('a clean file whose line endings differ from what git writes is not reported as failed', async () => {
    sh('config', 'core.autocrlf', 'true')
    put('lf.txt', 'a\nb\n')
    sh('add', '-A')
    sh('commit', '-qm', 'lf')
    const s = await snap()
    rm('lf.txt')
    const r = await undo(s)
    expect(r.left).toEqual([])
    expect(get('lf.txt').replace(/\r/g, '')).toBe('a\nb\n')
  })

  test.skipIf(process.platform === 'win32')('the store is open to its owner only, and private files keep their bits and are never on show', async () => {
    const mode = (p: string) => (fs.statSync(join(dir, p)).mode & 0o777).toString(8)
    put('.env', 'KEY=1')
    fs.chmodSync(join(dir, '.env'), 0o600)
    put('group.txt', 'g')
    fs.chmodSync(join(dir, 'group.txt'), 0o640)
    put('open.txt', 'o')
    fs.chmodSync(join(dir, 'open.txt'), 0o664)
    put('run.sh', 'r')
    fs.chmodSync(join(dir, 'run.sh'), 0o700)
    fs.chmodSync(join(dir, 'a.txt'), 0o600) // tracked and unchanged: git has no word for this
    const s = await snap()
    expect(mode('.git/ystack-undo')).toBe('700')
    for (const f of ['.env', 'group.txt', 'open.txt', 'run.sh', 'a.txt']) rm(f)
    // Every state a file passes through under the project, seen after each step of the restore.
    const seen: string[] = []
    const e = engine() as unknown as { process: { run: (...a: unknown[]) => Promise<unknown> }; fs: Record<string, (...a: unknown[]) => Promise<unknown>> }
    const look = () => {
      for (const f of ['.env', 'a.txt', 'run.sh']) if (has(f) && fs.statSync(join(dir, f)).size > 0) seen.push(`${f} ${mode(f)}`)
    }
    const { run } = e.process
    e.process.run = async (...a) => run(...a).finally(look)
    const { rename } = e.fs
    e.fs.rename = async (...a) => rename?.(...a).finally(look)
    const r = await apply(e as never, await repo(), s, { clock: await clock(), isExact: false })
    expect(r.left).toEqual([])
    expect(['.env', 'group.txt', 'open.txt', 'run.sh', 'a.txt'].map(mode)).toEqual(['600', '640', '664', '700', '600'])
    expect([...new Set(seen)].sort()).toEqual(['.env 600', 'a.txt 600', 'run.sh 700'])
    expect(get('.env')).toBe('KEY=1')
  })

  test('a folder that became a link: nothing outside the project is overwritten or removed', async () => {
    const link = (to: string, at: string) => fs.symlinkSync(to, join(dir, at), process.platform === 'win32' ? 'junction' : 'dir')
    const outside = fs.mkdtempSync(join(root, 'outside'))
    const theirs = () => fs.readdirSync(outside).map(f => [f, fs.readFileSync(join(outside, f), 'utf8')])
    fs.writeFileSync(join(outside, 'b.txt'), 'theirs')
    fs.writeFileSync(join(outside, 'c.txt'), 'theirs too')
    const before = theirs()
    put('src/b.txt', 'edited, so stored raw')
    const s = await snap()
    rm('src')
    link(outside, 'src')
    link(outside, 'made-since')
    const r = await undo(s, true)
    expect(theirs()).toEqual(before)
    // Windows leaves the link and says so; elsewhere the link goes and the folder is back.
    if (process.platform === 'win32') expect(r.left.map(x => x.path)).toContain('src/b.txt')
    else expect(get('src/b.txt')).toBe('edited, so stored raw')
  })

  test('a folder that turns into a link while the restore runs is refused', async () => {
    const outside = fs.mkdtempSync(join(root, 'outside'))
    fs.writeFileSync(join(outside, 'b.txt'), 'theirs')
    put('src/b.txt', 'edited')
    const s = await snap()
    put('src/b.txt', 'broken')
    const e = engine() as unknown as { process: { run: (argv: string[], init?: { cwd?: string }) => Promise<unknown> } }
    const { run } = e.process
    e.process.run = async (argv, init) => {
      const r = await run(argv, init)
      if (argv.includes('checkout-index') && argv.some(a => a.startsWith('--prefix='))) {
        rm('src')
        fs.symlinkSync(outside, join(dir, 'src'), process.platform === 'win32' ? 'junction' : 'dir')
      }
      return r
    }
    const r = await apply(e as never, await repo(), s, { clock: await clock(), isExact: false })
    expect(fs.readFileSync(join(outside, 'b.txt'), 'utf8')).toBe('theirs')
    expect(r.left.map(x => x.path)).toContain('src/b.txt')
    expect(r.restored).toEqual([])
  })

  for (const [how, broken] of [['cut short', { isStdoutTruncated: true }], ['ended with an error', { exitCode: 1 }]] as const)
  test.skipIf(process.platform === 'win32')(`when the list of private files ${how}, files come back readable by the owner only, and are named`, async () => {
    fs.chmodSync(join(dir, 'a.txt'), 0o600)
    put('open.txt', 'o')
    const e = engine() as unknown as { process: { run: (argv: string[], init?: object) => Promise<object> } }
    const { run } = e.process
    e.process.run = async (argv, init) => ({ ...(await run(argv, init)), ...(argv[0] === 'find' ? { stdout: '', ...broken } : {}) })
    const s = await take(e as never, await repo(), { clock: await clock(), why: 'x' })
    if (!s) throw new Error('no snapshot')
    rm('a.txt')
    rm('src')
    rm('open.txt')
    const r = await undo(s)
    const mode = (p: string) => (fs.statSync(join(dir, p)).mode & 0o777).toString(8)
    expect([mode('a.txt'), mode('src/b.txt'), mode('open.txt')]).toEqual(['600', '600', '644'])
    expect(r.closed.sort()).toEqual(['a.txt', 'src/b.txt'])
  })

  test('outside git there is no repository to snapshot', async () => {
    const out = fs.mkdtempSync(join(root, 'plain'))
    expect(await repoAt($, out, await clock())).toBeUndefined()
  })

  test('a file that changed is stored again, one that did not is not', async () => {
    const r = await repo()
    const cache = new Map()
    await ensureSide($, r, await clock())
    put('x.txt', 'one')
    put('y.txt', 'same')
    for (const f of ['x.txt', 'y.txt']) fs.utimesSync(join(dir, f), 1000, 1000)
    await buildTree($, r, { clock: await clock(), cache })
    expect(cache.size).toBe(2)
    put('x.txt', 'two')
    const s = await take($, r, { clock: await clock(), why: 'c', cache })
    rm('x.txt')
    rm('y.txt')
    if (s) await undo(s)
    expect([get('x.txt'), get('y.txt')]).toEqual(['two', 'same'])
  })

  test('buildTree leaves no temporary index behind', async () => {
    const r = await repo()
    await snap()
    await buildTree($, r, { clock: await clock() })
    expect(fs.readdirSync(r.side).filter(f => /^(index|out)-/.test(f))).toEqual([])
  })
})
