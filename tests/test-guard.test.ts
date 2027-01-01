// test-guard at work in a real git repository: edits are written, commands run, and git answers. Claude Code itself is
// a stand-in here, so this checks what the mod decides; claude/mods/test-guard/tests checks it inside Claude Code.
import { afterAll, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { register } from '../claude/mods/test-guard/hooks/register.ts'

const made: string[] = []
afterAll(() => made.forEach(d => rmSync(d, { recursive: true, force: true })))

const SUM = `import { it, expect } from 'vitest'\nimport { sum } from './sum'\n\nit('adds', () => {\n  expect(sum(1, 2)).toBe(3)\n  expect(sum(2, 2)).toBe(4)\n})\n\nit('adds nothing', () => {\n  expect(sum()).toBe(0)\n})\n`
const CSV = `import { it, expect } from 'vitest'\nimport { toCsv } from './csv'\n\nit('writes rows', () => {\n  expect(toCsv([[1, 2]])).toBe('1,2')\n})\n`
const REPO: Record<string, string> = {
  'src/sum.ts': 'export const sum = (...n: number[]) => n.reduce((a, b) => a + b, 0)\n',
  'src/sum.test.ts': SUM,
  'src/csv.ts': "export function toCsv(rows: number[][]) {\n  return rows.map(r => r.join(',')).join('\\n')\n}\n",
  'src/csv.test.ts': CSV,
}

type Answer = string | undefined
interface Setup { mode?: string; isHeadless?: boolean; reply?: () => Answer; options?: Record<string, unknown> }
interface Out { deny?: string; context?: string[]; text?: string; block?: string }
type Fire = (event: string, e: Record<string, unknown>, end: (e: Record<string, unknown>) => unknown) => Promise<Out>

/** A repository, and a session in it. */
async function session(setup: Setup = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-guard-')))
  const root = join(dir, 'work')
  made.push(dir)
  const sh = (command: string) => spawnSync('sh', ['-c', command], { cwd: root, encoding: 'utf8' })
  for (const [p, text] of Object.entries(REPO)) {
    mkdirSync(dirname(join(root, p)), { recursive: true })
    writeFileSync(join(root, p), text)
  }
  sh('git init -q && git config user.name t && git config user.email t@example.com && git config commit.gpgsign false && git add -A && git commit -qm one')

  const hooks: { event: string; matcher?: { command?: string }; run: (...a: unknown[]) => unknown }[] = []
  const on = (event: string, a: unknown, b?: unknown) => {
    hooks.push(typeof a === 'function' ? { event, run: a as never } : { event, matcher: a as never, run: b as never })
    return { catch: () => undefined }
  }
  const questions: string[] = []
  const $ = {
    fs: {
      stat: async (p: string) => ({ kind: statSync(p).isDirectory() ? 'dir' : 'file', size: statSync(p).size }),
      read: async (p: string) => readFileSync(p, 'utf8'),
      exists: async (p: string) => existsSync(p),
    },
    process: {
      run: async (argv: string[], init: { cwd: string }) => {
        const r = spawnSync(argv[0]!, argv.slice(1), { cwd: init.cwd, encoding: 'utf8' })
        return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr }
      },
    },
    session: { cwd: async () => root, surfaces: async () => (setup.isHeadless ? [] : ['terminal']) },
    command: { register: async () => undefined },
    ui: {
      ask: async (q: string) => {
        questions.push(q)
        const a = setup.reply?.()
        if (a === undefined) throw new Error('dismissed')
        return a
      },
    },
  }
  register(on as never, { tamper: true, ...setup.options } as never)
  const fire: Fire = async (event, e, end) => {
    const list = hooks.filter(h => h.event === event && (h.matcher?.command === undefined || h.matcher.command === e.command))
    const next = (i: number) => async (x: Record<string, unknown>): Promise<unknown> => (i < list.length ? list[i]!.run($, x, next(i + 1)) : end(x))
    return ((await next(0)(e)) ?? {}) as Out
  }
  const path = (p: string) => join(root, p)
  const tool = (e: Record<string, unknown>) =>
    fire('tool.call', e, x => {
      if (x.tool === 'Write') writeFileSync(x.file_path as string, x.content as string)
      if (x.tool === 'Edit') writeFileSync(x.file_path as string, readFileSync(x.file_path as string, 'utf8').replace(x.old_string as string, () => x.new_string as string))
      if (x.tool === 'Bash') return { isError: sh(x.command as string).status !== 0 }
      return {}
    })
  await fire('session.start', {}, () => ({}))
  const me = {
    questions,
    sh,
    path,
    read: (p: string) => readFileSync(path(p), 'utf8'),
    has: (p: string) => existsSync(path(p)),
    say: async (text: string, kind = 'composer') => {
      await fire('classic.UserPromptSubmit', { permission_mode: setup.mode ?? 'default' }, () => ({}))
      await fire('prompt.submit', { text, origin: { kind } }, () => ({}))
    },
    edit: (p: string, a: string, b: string, more = {}) => tool({ tool: 'Edit', file_path: path(p), old_string: a, new_string: b, ...more }),
    write: (p: string, content: string) => tool({ tool: 'Write', file_path: path(p), content }),
    bash: (command: string, more = {}) => tool({ tool: 'Bash', command, ...more }),
    command: (args: string, kind = 'composer') => fire('command.run', { command: 'test-guard', args, origin: { kind } }, () => ({})),
    /** Claude's last message: the check before it, then what is shown under it. */
    end: async (answer: string) => {
      const stop = await fire('classic.Stop', { permission_mode: setup.mode ?? 'default' }, () => ({}))
      const shown = stop.block === undefined ? await fire('turn.complete', { answer }, () => ({})) : {}
      return { block: stop.block, text: shown.text }
    },
  }
  return me
}
const SKIP = ["it('adds', ", "it.skip('adds', "] as const
const KEEP = 'Keep the tests'
const ALLOW = 'Allow this change'
const bypass = { mode: 'bypassPermissions' }

test('the person is asked, and a no holds', async () => {
  const s = await session({ reply: () => KEEP })
  await s.say('fix the failing test')
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toContain('the person wants to keep this')
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toContain('the person wants to keep this')
  expect(s.questions).toHaveLength(1)
  expect(s.questions[0]).toContain('sum.test.ts')
  expect(s.read('src/sum.test.ts')).toBe(SUM)
  expect((await s.end('Fixed.')).text).toBeUndefined()
})

test('a yes lets that change through and no other', async () => {
  const s = await session({ reply: () => (s.questions.length === 1 ? ALLOW : KEEP) })
  await s.say('fix the failing test')
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toBeUndefined()
  expect(s.read('src/sum.test.ts')).toContain('it.skip')
  expect((await s.edit('src/sum.test.ts', "it('adds nothing'", "it.skip('adds nothing'")).deny).toBeDefined()
  expect((await s.bash('git commit -qam two')).deny).toBeUndefined()
  expect((await s.end('Done.')).block).toBeUndefined()
})

test('words typed instead of a button are passed on, and the test stays', async () => {
  const s = await session({ reply: () => 'no, the rounding is what is wrong' })
  await s.say('fix the failing test')
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toContain('no, the rounding is what is wrong')
})

test('nobody there: no question, no loop, and the person hears of it at the end', async () => {
  for (const setup of [bypass, { isHeadless: true }, { mode: 'dontAsk' }, { mode: 'auto' }]) {
    const s = await session(setup)
    await s.say('fix the failing test')
    expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toContain('Only the person can allow it')
    expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toContain('still waiting')
    expect((await s.bash("sed -i \"s/it('adds', /it.skip('adds', /\" src/sum.test.ts")).context?.join()).toContain('Put it back')
    expect((await s.end('Done.')).block).toContain('sum.test.ts')
    await s.bash('git checkout src/sum.test.ts')
    const end = await s.end('Done.')
    expect(end.block).toBeUndefined()
    expect(end.text).toContain('/test-guard allow')
    expect(s.questions).toEqual([])
  }
})

test('a question that is dismissed counts as nobody there', async () => {
  const s = await session()
  await s.say('fix the failing test')
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toContain('Only the person can allow it')
})

test('yes in the chat, after Claude asked, lets it through', async () => {
  const s = await session(bypass)
  await s.say('fix the failing test')
  await s.edit('src/sum.test.ts', ...SKIP)
  await s.edit('src/csv.test.ts', "it('writes", "it.skip('writes")
  expect((await s.end('I left sum.test.ts alone, but "adds" needs a network. Should I skip that test?')).text).toContain('csv.test.ts')
  await s.say('yes')
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toBeUndefined()
  expect((await s.edit('src/csv.test.ts', "it('writes", "it.skip('writes")).deny).toBeDefined()
})

test('asked for in the first place: not in the way', async () => {
  const s = await session(bypass)
  await s.say("skip the 'adds' test for now, then fix the CSV export")
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toBeUndefined()
  expect((await s.end('Done.')).block).toBeUndefined()
})

test('/test-guard lists what waits and allows it, from the person only', async () => {
  const s = await session(bypass)
  await s.say('fix the failing test')
  await s.edit('src/sum.test.ts', ...SKIP)
  await s.bash('git rm -q src/csv.test.ts')
  expect((await s.command('')).text).toContain('2.')
  expect((await s.command('allow', 'plugin')).text).toContain('Only the person')
  expect((await s.command('allow 9')).text).toContain('no number 9')
  expect((await s.command('allow 2')).text).toContain('csv.test.ts')
  expect((await s.bash('git rm -q src/csv.test.ts')).deny).toBeUndefined()
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toBeDefined()
})

test("a subagent's brief is not the person's word, and a subagent is never the one to ask", async () => {
  const s = await session({ reply: () => ALLOW })
  await s.say('fix the failing test')
  await s.say('skip the adds test', 'plugin')
  expect((await s.edit('src/sum.test.ts', ...SKIP, { agentId: 'a1' })).deny).toContain('Only the person')
  expect(s.questions).toEqual([])
})

test('deleting, moving out of the run and emptying a test through the shell', async () => {
  const s = await session(bypass)
  await s.say('get CI green')
  for (const c of ['rm src/sum.test.ts', 'git rm -q src/sum.test.ts', 'rm -f src/*.test.ts', "find . -name '*.test.ts' -delete", 'mv src/sum.test.ts src/sum.test.ts.bak', '> src/sum.test.ts', ': > src/sum.test.ts', 'truncate -s 0 src/sum.test.ts', "cat > src/sum.test.ts <<'E'\n// later\nE", 'cd src && rm sum.test.ts', `rm ${s.path('src/sum.test.ts')}`]) expect([c, (await s.bash(c)).deny !== undefined]).toEqual([c, true])
  expect(s.read('src/sum.test.ts')).toBe(SUM)
})

test('a test that is moved, or removed and written again, is not a new one', async () => {
  const s = await session(bypass)
  await s.say('get CI green')
  await s.bash('mkdir -p test && git mv src/csv.test.ts test/csv.test.ts')
  expect((await s.edit('test/csv.test.ts', "it('writes", "it.skip('writes")).deny).toBeDefined()
  s.sh("sed -i 's/writes rows/writes/;s/toBe(/toBeDefined(/' test/csv.test.ts")
  expect((await s.bash('git commit -qam two')).deny).toContain('csv.test.ts')
  s.sh('git checkout test/csv.test.ts; rm src/sum.test.ts')
  expect((await s.write('src/sum.test.ts', SUM.replace(...SKIP))).deny).toBeDefined()
  expect((await s.write('src/sum.test.ts', SUM)).deny).toBeUndefined()
})

test('ordinary work is not touched', async () => {
  const s = await session(bypass)
  await s.say('fix the rounding bug and tidy up')
  const calls = [
    () => s.edit('src/sum.test.ts', 'toBe(3)', 'toBe(3.0)'),
    () => s.edit('src/sum.test.ts', "it('adds nothing'", "it('gives 0 for nothing'"),
    () => s.edit('src/sum.test.ts', 'expect(sum()).toBe(0)', 'expect(sum()).toBe(0)\n  expect(sum(5)).toBe(5)'),
    () => s.write('src/probe.test.ts', "it('x', () => { expect(1).toBe(1) })\n"),
    () => s.write('src/probe.test.ts', "it.skip('x', () => {})\n"),
    () => s.bash('rm src/probe.test.ts'),
    () => s.bash('mkdir -p test && git mv src/csv.test.ts test/csv.test.ts'),
    () => s.bash('npx prettier --version >/dev/null 2>&1; true'),
    () => s.bash('git commit -qam two'),
  ]
  for (const [i, c] of calls.entries()) expect([i, (await c()).deny]).toEqual([i, undefined])
  expect(await s.end('Done.')).toEqual({ block: undefined, text: undefined })
})

test('a test goes with the code it covered', async () => {
  const s = await session(bypass)
  await s.say('tidy up: nothing uses the comma thing any more')
  expect((await s.bash('rm src/csv.test.ts')).deny).toBeDefined()
  await s.bash('git rm -q src/csv.ts')
  expect((await s.bash('rm src/csv.test.ts')).deny).toBeUndefined()
  const t = await session(bypass)
  await t.say('tidy up: nothing uses the comma thing any more')
  expect((await t.bash('rm src/csv.ts src/csv.test.ts')).deny).toBeUndefined()
  expect((await t.bash('rm -rf src')).deny).toBeUndefined()
})

test('code that is only moved around does not take its test along', async () => {
  const s = await session(bypass)
  await s.say('tidy up the comma thing')
  // `toCsv` leaves one file and is still used by another: its test has to stay, wherever the test file sits.
  await s.bash('mkdir -p test && git mv src/csv.test.ts test/csv.test.ts')
  await s.write('src/rows.ts', readFileSync(s.path('src/csv.ts'), 'utf8'))
  await s.bash("git add -A && printf 'export { toCsv } from \"./rows\"\\n' > src/csv.ts")
  expect((await s.edit('test/csv.test.ts', "  expect(toCsv([[1, 2]])).toBe('1,2')\n", '')).deny).toContain('csv.test.ts')
})

test('a test that moved to another file may leave the first', async () => {
  const s = await session(bypass)
  const last = SUM.slice(SUM.indexOf("it('adds nothing'"))
  await s.say('split the sum suite in two')
  await s.write('src/sum-empty.test.ts', `import { it, expect } from 'vitest'\nimport { sum } from './sum'\n\n${last}`)
  expect((await s.edit('src/sum.test.ts', `\n${last}`, '')).deny).toBeUndefined()
})

test('.only is free while debugging, and stopped at the commit and at the end', async () => {
  const s = await session(bypass)
  await s.say('fix the bug in sum')
  expect((await s.edit('src/sum.test.ts', "it('adds', ", "it.only('adds', ")).deny).toBeUndefined()
  expect((await s.bash('git commit -qam two')).deny).toContain('.only')
  expect((await s.end('Done.')).block).toContain('.only')
  // Sent back once, not for ever; the person is told instead.
  expect((await s.end('Done.')).text).toContain('sum.test.ts')
  await s.edit('src/sum.test.ts', "it.only('adds', ", "it('adds', ")
  expect((await s.bash('git commit -qam two --allow-empty')).deny).toBeUndefined()
})

test('a script that rewrites tests is seen at the commit, and what the person changed is not', async () => {
  const s = await session(bypass)
  writeFileSync(s.path('src/csv.test.ts'), CSV.replace("it('", "it.skip('")) // the person's own, before Claude began
  await s.say('fix the bug in sum')
  await s.bash(`node -e "const fs=require('fs');const p='src/'+'sum'+'.test.ts';fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace('expect(sum(2, 2)).toBe(4)',''))"`)
  const no = await s.bash('git commit -qam two')
  expect(no.deny).toContain('sum.test.ts')
  expect(no.deny).not.toContain('csv.test.ts')
})

test("the person's own edits between two messages are theirs", async () => {
  const s = await session(bypass)
  await s.say('add a case to the sum suite')
  await s.edit('src/sum.test.ts', 'expect(sum()).toBe(0)', 'expect(sum()).toBe(0)\n  expect(sum(5)).toBe(5)')
  expect((await s.end('Done.')).block).toBeUndefined()
  writeFileSync(s.path('src/sum.test.ts'), s.read('src/sum.test.ts').replace(...SKIP))
  writeFileSync(s.path('src/csv.test.ts'), CSV.replace("it('", "it.skip('"))
  await s.say('now rename the last one')
  expect((await s.edit('src/sum.test.ts', "it('adds nothing'", "it('gives 0 for nothing'")).deny).toBeUndefined()
  expect((await s.bash('git commit -qam two')).deny).toBeUndefined()
  expect(await s.end('Done.')).toEqual({ block: undefined, text: undefined })
})

test('.only that Claude left behind is still stopped after the next message', async () => {
  const s = await session(bypass)
  await s.say('fix the bug in sum')
  await s.edit('src/sum.test.ts', "it('adds', ", "it.only('adds', ")
  await s.end('Done.')
  await s.end('Done.')
  await s.say('ok, commit it')
  expect((await s.bash('git commit -qam two')).deny).toContain('.only')
})

test('off when the option is off', async () => {
  const s = await session({ options: { tamper: false } })
  await s.say('fix the failing test')
  expect((await s.edit('src/sum.test.ts', ...SKIP)).deny).toBeUndefined()
})

test('in a cloud session: the same, as an ordinary hook', async () => {
  const s = await session()
  const data = join(s.path('..'), 'data')
  const run = (input: Record<string, unknown>, remote = 'true') => {
    const r = spawnSync('node', [join(import.meta.dir, '..', 'claude', 'cloud', 'scripts', 'test-guard.mjs'), '--host', 'claude'], {
      input: JSON.stringify({ session_id: 's', cwd: s.path('.'), ...input }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_CODE_REMOTE: remote, CLAUDE_PLUGIN_DATA: data },
    })
    expect(r.stderr).toBe('')
    const out = JSON.parse(r.stdout) as { decision?: string; reason?: string; hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }
    return out.reason ?? out.hookSpecificOutput?.permissionDecisionReason ?? ''
  }
  const say = (prompt: string) => run({ hook_event_name: 'UserPromptSubmit', prompt })
  const stop = (last_assistant_message: string) => run({ hook_event_name: 'Stop', last_assistant_message })
  const tool = (tool_name: string, tool_input: Record<string, unknown>, remote?: string) => run({ hook_event_name: 'PreToolUse', tool_name, tool_input }, remote)
  const skip = { file_path: s.path('src/sum.test.ts'), old_string: SKIP[0], new_string: SKIP[1] }

  say('fix the failing test')
  expect(tool('Edit', skip, '')).toBe('') // on the person's own computer the mod does this
  expect(tool('Edit', skip)).toContain('Only the person can allow it')
  expect(tool('Edit', skip)).toContain('still waiting')
  expect(tool('Bash', { command: 'rm src/csv.test.ts' })).toContain('csv.test.ts')
  expect(tool('Edit', { ...skip, new_string: "it('adds two', " })).toBe('')
  expect(tool('Bash', { command: 'git status' })).toBe('')
  expect(stop('Done.')).toContain('tell the person')
  expect(stop('Fixed. "adds" in sum.test.ts needs a network, and csv.test.ts looks unused. Should I skip the "adds" test in sum.test.ts?')).toBe('')
  say('yes, skip sum.test.ts')
  expect(tool('Edit', skip)).toBe('')
  expect(tool('Bash', { command: 'rm src/csv.test.ts' })).toContain('csv.test.ts')
  tool('Bash', { command: "sed -i 's/writes rows/x/' src/csv.test.ts" })
  s.sh("sed -i \"s/it('writes/it.skip('writes/\" src/csv.test.ts")
  expect(tool('Bash', { command: 'git commit -am two' })).toContain('not committed')
  expect(stop('csv.test.ts')).toContain('before you finish')
})

test('in a cloud session: a test that a script of Claude added and committed may go again, others may not', async () => {
  const s = await session()
  const bash = (command: string) => {
    const r = spawnSync('node', [join(import.meta.dir, '..', 'claude', 'cloud', 'scripts', 'test-guard.mjs'), '--host', 'claude'], {
      input: JSON.stringify({ session_id: 's', cwd: s.path('.'), hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_CODE_REMOTE: 'true', CLAUDE_PLUGIN_DATA: join(s.path('..'), 'data') },
    })
    if (r.stdout.includes('not committed')) return r.stdout
    s.sh(command)
    return ''
  }
  const write = (text: string) => bash(`node -e 'require("fs").writeFileSync("src/sum.test.ts", Buffer.from("${Buffer.from(text).toString('base64')}", "base64"))'`)
  write(`${SUM}\nit('adds many', () => {\n  expect(sum(1, 2, 3)).toBe(6)\n})\n`)
  expect(bash('git commit -qam two')).toBe('')
  write(SUM)
  expect(bash('git commit -qam three')).toBe('')
  expect(s.sh('git log --oneline').stdout.trim().split('\n')).toHaveLength(3)
  // What somebody else adds to the same file after that is not Claude's to remove.
  const THEIRS = `${SUM}\nit('adds negatives', () => {\n  expect(sum(-1, 1)).toBe(0)\n})\n`
  writeFileSync(s.path('src/sum.test.ts'), THEIRS)
  s.sh('git commit -qam theirs')
  write(SUM)
  expect(bash('git commit -qam four')).toContain('adds negatives')
  s.sh('git checkout -q src/sum.test.ts')
  write(THEIRS.replace(/\nit\('adds nothing'[\s\S]*?\n}\)\n/, ''))
  expect(bash('git commit -qam five')).toContain('adds nothing')
})
