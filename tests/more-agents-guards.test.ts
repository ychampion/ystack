// The guards for OpenClaw, Hermes and Gemini CLI. Their scripts must be byte for byte the files of the same name in
// antigravity/plugins/ystack-guards/scripts, and ask.mjs the one in openclaw/plugins/ystack-guards/scripts. Edit there, then copy:
//   for d in openclaw/plugins hermes/plugins gemini/extensions; do for f in lib popular push-guard package-bouncer; do cp antigravity/plugins/ystack-guards/scripts/$f.mjs $d/ystack-guards/scripts/; done; done
//   for d in hermes/plugins gemini/extensions; do cp openclaw/plugins/ystack-guards/scripts/ask.mjs $d/ystack-guards/scripts/; done
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import plugin, { beforeToolCall, folderOf } from '../openclaw/plugins/ystack-guards/index.js'
import { check } from '../openclaw/plugins/ystack-guards/scripts/ask.mjs'

const root = join(import.meta.dir, '..')
const OPENCLAW = 'openclaw/plugins/ystack-guards'
const HERMES = 'hermes/plugins/ystack-guards'
const GEMINI = 'gemini/extensions/ystack-guards'
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8').replace(/\r\n/g, '\n')

let repo = ''
beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'ystack-more-agents-'))
  const git = (...args: string[]) => expect(spawnSync('git', args, { cwd: repo }).status).toBe(0)
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', repo)
  writeFileSync(join(repo, 'config.js'), `export const key = '${'AKIA' + 'Z7Q2M4X9K1B8V5N3'}'\n`)
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x')
})
afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('one shared source', () => {
  for (const dir of [OPENCLAW, HERMES, GEMINI]) {
    test(dir, () => {
      expect(readdirSync(join(root, dir, 'scripts')).sort()).toEqual(['ask.mjs', 'lib.mjs', 'package-bouncer.mjs', 'popular.mjs', 'push-guard.mjs'])
      for (const f of ['lib.mjs', 'popular.mjs', 'push-guard.mjs', 'package-bouncer.mjs']) expect(read(dir, 'scripts', f)).toBe(read('antigravity/plugins/ystack-guards/scripts', f))
      expect(read(dir, 'scripts', 'ask.mjs')).toBe(read(OPENCLAW, 'scripts', 'ask.mjs'))
    })
  }
})

describe('the answer for one command', () => {
  const guards = (...answers: unknown[]) => ({ guards: answers.map((a, k) => [`g${k}`, a] as [string, () => unknown]), budgetMs: 20 })
  test('a deny from any guard wins over an ask; an allow is no answer', async () => {
    expect(await check('x', repo, guards(() => ({ decision: 'ask', reason: 'a' }), () => ({ decision: 'deny', reason: 'd' })))).toEqual({ decision: 'deny', reason: 'd' })
    expect(await check('x', repo, guards(() => ({ decision: 'ask', reason: 'a' }), () => ({ decision: 'allow' })))).toEqual({ decision: 'ask', reason: 'a' })
    expect(await check('x', repo, guards(() => ({ decision: 'allow' })))).toBeUndefined()
  })
  test('a guard that crashes or never answers lets the command through', async () => {
    expect(await check('x', repo, guards(() => { throw new Error('boom') }, () => new Promise(() => {})))).toBeUndefined()
  })
  test('no command is no question', async () => {
    expect(await check(undefined as unknown as string, repo)).toBeUndefined()
  })
})

describe('OpenClaw', () => {
  const folder = async () => repo
  test('a push with a key is blocked, from the folder the agent works in', async () => {
    const out = await beforeToolCall({ toolName: 'exec', params: { command: 'git push origin main' } }, {}, { folder })
    expect(out?.block).toBe(true)
    expect(out?.blockReason).toContain('config.js')
    expect(out?.blockReason).not.toContain('AKIA')
  })
  test('a relative workdir is read from that folder', async () => {
    const seen: string[] = []
    await beforeToolCall({ toolName: 'exec', params: { command: 'ls', workdir: 'packages' } }, {}, { folder, ask: async (_c: string, cwd: string) => void seen.push(cwd) })
    expect(seen).toEqual([join(repo, 'packages')])
  })
  test('an ask becomes an approval, and other tools are left alone', async () => {
    const ask = async () => ({ decision: 'ask', reason: 'two days old' })
    expect((await beforeToolCall({ toolName: 'exec', params: { command: 'npm i x' } }, {}, { ask }))?.requireApproval).toMatchObject({ description: 'two days old', allowedDecisions: ['allow-once', 'deny'] })
    expect(await beforeToolCall({ toolName: 'read', params: { path: 'x' } }, {}, { ask })).toBeUndefined()
    expect(await beforeToolCall({ toolName: 'exec', toolKind: 'code_mode_exec', params: { code: 'x' } }, {}, { ask })).toBeUndefined()
  })
  test('a long reason is cut to what an approval can hold', async () => {
    const out = await beforeToolCall({ toolName: 'exec', params: { command: 'npm i a b c' } }, {}, { ask: async () => ({ decision: 'ask', reason: 'word '.repeat(300) }) })
    expect(out?.requireApproval?.description.length).toBeLessThanOrEqual(512)
    expect(out?.requireApproval?.description).toEndWith('word…')
  })
  test('the hook may take as long as both guards', () => {
    const on: unknown[][] = []
    plugin.register({ on: (...args: unknown[]) => void on.push(args) })
    expect(on.map(a => [a[0], a[2]])).toEqual([['before_tool_call', { timeoutMs: 45_000 }]])
  })
  test('the folder: the session first, then the workspace, and undefined when OpenClaw can not say', async () => {
    const api = (entry: unknown) => ({ runtime: { config: { current: () => ({}) }, agent: { session: { getSessionEntryAsync: async () => entry }, resolveAgentWorkspaceDir: (_: unknown, id: string) => `/ws/${id}` } } })
    expect(await folderOf(api({ spawnedCwd: '/s' }), { agentId: 'a', sessionKey: 'k' })).toBe('/s')
    expect(await folderOf(api(undefined), { agentId: 'a', sessionKey: 'k' })).toBe('/ws/a')
    expect(await folderOf({}, {})).toBeUndefined()
  })
  test('the manifests name the same plugin and version', () => {
    const [pkg, plugin] = [JSON.parse(read(OPENCLAW, 'package.json')), JSON.parse(read(OPENCLAW, 'openclaw.plugin.json'))]
    expect([pkg.name, pkg.version]).toEqual([plugin.id, plugin.version])
  })
})

/** Starts ask.mjs the way the agent does: with its JSON on stdin. */
const started = (dir: string, input: unknown) => {
  const r = spawnSync('node', [join(root, dir, 'scripts', 'ask.mjs')], { input: JSON.stringify(input), cwd: root, encoding: 'utf8' })
  return JSON.parse(r.stdout)
}

test('Hermes: the command and folder go in, one answer comes out', () => {
  expect(started(HERMES, { command: 'git push origin main', cwd: repo })).toMatchObject({ decision: 'deny' })
  expect(started(HERMES, { command: 'git status', cwd: repo })).toEqual({})
  expect(read(HERMES, '__init__.py')).toContain('"scripts" / "ask.mjs"')
})

test('Hermes: the folder follows the terminal, and a yes to one command covers that command only', () => {
  // The plugin's own Python, with a stand-in for Hermes' SDK and for the guards.
  const script = `
import importlib.util, json, sys, types
NS = types.SimpleNamespace
class Plugin:
    def on(self, event):
        return lambda f: f
hooks = types.ModuleType("hermes_sdk.hooks")
class RequestApproval:
    def __init__(self, reason, rule_key=None):
        self.rule_key = rule_key
hooks.RequestApproval = RequestApproval
hooks.ToolBlock = hooks.ToolFinished = hooks.ToolProposed = NS
hooks.tool = NS(before_call=1, finished=2)
sdk = types.ModuleType("hermes_sdk")
sdk.Plugin, sdk.HookContext = Plugin, NS
sys.modules.update({"hermes_sdk": sdk, "hermes_sdk.hooks": hooks})
spec = importlib.util.spec_from_file_location("guards", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
seen = []
m.check = lambda command, cwd: seen.append(cwd) or {"decision": "ask", "reason": "new"}
ctx = NS(session=NS(cwd="/start"))
run = lambda command, session="a", **args: m.guard(ctx, NS(tool_name="terminal", session_id=session, args={"command": command, **args}))
end = lambda result, **args: m.moved(ctx, NS(tool_name="terminal", session_id="a", args=args, result=json.dumps(result)))
one = run("npm i x")
end({"output": "", "cwd": "/start/repo"}); run("npm i x")
end({"output": ""}); end({"output": "", "cwd": "/else"}, workdir="/tmp"); two = run("npm i y")
run("npm i x", session="b")
print(json.dumps({"seen": seen, "keys": [one.rule_key, two.rule_key]}))
`
  const r = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', script, join(root, HERMES, '__init__.py')], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
  const { seen, keys } = JSON.parse(r.stdout || JSON.stringify({ error: r.stderr }))
  expect(seen).toEqual(['/start', '/start/repo', '/start/repo', '/start'])
  expect(keys[0]).toStartWith('ystack:')
  expect(keys[0]).not.toBe(keys[1])
})

test('Gemini CLI: a deny with the reason, nothing for a command that may run', () => {
  const input = (command: string) => ({ hook_event_name: 'BeforeTool', tool_name: 'run_shell_command', tool_input: { command }, cwd: repo })
  expect(started(GEMINI, input('git push origin main'))).toMatchObject({ decision: 'deny' })
  expect(started(GEMINI, input('git status'))).toEqual({})
  expect(read(GEMINI, 'hooks', 'hooks.json')).toContain('${extensionPath}/scripts/ask.mjs')
})
