// A stand-in for Claude Code that runs every mod of a bundle together, in a real folder with real git, and no model.
// It knows enough to replay what an agent does and see what comes back: refused calls, notes, and stops sent back.
// Claude Code itself runs each mod's own tests (claude/mods/*/tests); this is for what the mods do to each other.
import { mock } from 'bun:test'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
type Atom = { value: unknown }
mock.module('claude-code', () => ({
  atom: (_: unknown, initial: unknown) => ({ value: initial }),
  read: async (_: unknown, a: Atom) => a.value,
  update: async (_: unknown, a: Atom, f: (v: unknown) => unknown) => void (a.value = f(a.value)),
  memberOf: () => undefined,
}))
const jsx = () => null
mock.module('react/jsx-dev-runtime', () => ({ jsxDEV: jsx, Fragment: null }))
mock.module('react/jsx-runtime', () => ({ jsx, jsxs: jsx, Fragment: null }))

export type Result = { deny?: string; text?: string; isError?: boolean; context?: string[] }
export type Call = Record<string, unknown> & { tool: string }
type Next = ((e: unknown) => Promise<unknown>) & { called: boolean; error?: Error }
type Hook = { mod: string; event: string; match?: Record<string, unknown>; run: (...a: unknown[]) => unknown; rescue?: (...a: unknown[]) => unknown }

type Manifest = { dependencies?: string[]; userConfig?: Record<string, { default?: unknown }> }
const manifest = (path: string): Manifest => JSON.parse(fs.readFileSync(join(ROOT, path), 'utf8')) as Manifest
/** The mods of the full bundle that can touch a call, a prompt or a stop; the rest only draw. */
const DRAWS = new Set(['living-themes', 'image-theme', 'session-board', 'self-learning', 'ystack-setup', 'ystack-stats', 'weekly-digest', 'transcript-compress', 'model-checkup', 'session-recovery'])
export const BUNDLE = (manifest('claude/bundle/.claude-plugin/plugin.json').dependencies ?? []).filter(m => !DRAWS.has(m))
/** Every extra a person can turn on with `/ystack on`, as options per mod. */
export const EXTRAS: Record<string, Record<string, unknown>> = {}
for (const f of fs.readdirSync(join(ROOT, 'claude/extras')))
  for (const r of JSON.parse(fs.readFileSync(join(ROOT, 'claude/extras', f), 'utf8')) as { mod: string; option: string | null; value: unknown }[])
    if (r.option !== null) (EXTRAS[r.mod] ??= {})[r.option] = r.value

const matches = (want: unknown, got: unknown): boolean =>
  want instanceof RegExp ? want.test(String(got)) : Array.isArray(want) ? want.some(w => matches(w, got)) : want === got

export type World = {
  /** What the model answers when a mod asks it something; `who` is the mod. */
  model?: (who: string, prompt: string, system: string) => string
  /** What a registry or another site answers, by address; undefined is "no such page". */
  web?: (url: string) => unknown
  /** What a command prints, for programs that aren't run for real; undefined runs it in the folder. */
  shell?: (command: string) => Result | undefined
  options?: Record<string, Record<string, unknown>>
  files?: Record<string, string>
  mods?: readonly string[]
}

let loads = 0
/** A session in a fresh git project, with the mods loaded anew. */
export async function open(world: World = {}) {
  const top = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'stops-')))
  const [home, root] = [join(top, 'home'), join(top, 'shop')]
  for (const d of [home, root]) fs.mkdirSync(d)
  const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' })
  const put = (path: string, text: string) => (fs.mkdirSync(dirname(path), { recursive: true }), fs.writeFileSync(path, text))
  git('init', '-q', '-b', 'work')
  for (const [name, text] of Object.entries({ 'README.md': '# shop\n', ...world.files })) put(join(root, name), text)
  git('add', '-A')
  git('commit', '-qm', 'start')

  const hooks: Hook[] = []
  const store = new Map<string, unknown>()
  const submitted: { text: string; mod: string }[] = []
  const asked: { mod: string; prompt: string }[] = []
  const agents = new Map<string, string>()
  const timers = new Set<() => unknown>()
  let now = Date.UTC(2027, 0, 2, 1)
  let isAborted = false
  let step = 0

  const engine = (mod: string) => {
    const known: Record<string, Record<string, unknown>> = {
      fs: {
        read: async (p: string) => fs.readFileSync(p, 'utf8'),
        write: async (p: string, t: string) => put(p, t),
        exists: async (p: string) => p !== '/.dockerenv' && p !== '/run/.containerenv' && fs.existsSync(p),
        list: async (p: string) => fs.readdirSync(p, { withFileTypes: true }).map(d => ({ name: d.name, kind: d.isDirectory() ? 'directory' : 'file' })),
        stat: async (p: string) => ((s: fs.Stats) => ({ kind: s.isDirectory() ? 'directory' : 'file', size: s.size, mtimeMs: s.mtimeMs, modifiedAt: s.mtimeMs }))(fs.statSync(p)),
        remove: async (p: string) => fs.rmSync(p, { recursive: true, force: true }),
      },
      env: { get: async (k: string) => (k === 'HOME' ? home : k === 'TMPDIR' ? top : undefined), set: async () => ({}) },
      clock: { now: async () => now, after: (_: number, f: () => unknown) => (timers.add(f), { cancel: () => timers.delete(f) }), every: () => ({ cancel: () => undefined }) },
      session: {
        root: async () => root,
        cwd: async () => root,
        id: async () => 's1',
        model: async () => 'claude-next-1',
        messages: async () => [],
        usage: async () => ({ cost: { usd: 0 }, rateLimits: [], context: { tokens: 1000, window: 200_000 } }),
        surfaces: async () => [],
        info: async () => ({}),
        compact: async () => undefined,
        send: async () => ({ isDelivered: false }),
      },
      store: {
        get: async (k: string) => store.get(`${mod}/${k}`),
        set: async (k: string, v: unknown) => void store.set(`${mod}/${k}`, v),
        delete: async (k: string) => void store.delete(`${mod}/${k}`),
        keys: async () => [...store.keys()].filter(k => k.startsWith(`${mod}/`)).map(k => k.slice(mod.length + 1)),
      },
      process: {
        run: async (argv: string[], o: { cwd?: string; stdin?: string } = {}) => {
          const r = spawnSync(argv[0] as string, argv.slice(1), { cwd: o.cwd ?? root, input: o.stdin ?? '', encoding: 'utf8', timeout: 20_000 })
          if (r.error) throw r.error
          return { exitCode: r.status ?? 1, stdout: r.stdout, stderr: r.stderr, isStdoutTruncated: false, isStderrTruncated: false }
        },
      },
      model: {
        complete: async (q: { prompt: string; system?: string }) => {
          asked.push({ mod, prompt: q.prompt })
          const text = world.model?.(mod, q.prompt, q.system ?? '')
          return text === undefined ? { isAnswered: false, reason: 'no model here' } : { isAnswered: true, text, usage: {} }
        },
        classify: async () => undefined,
      },
      agent: { list: async () => [...agents].map(([id, status]) => ({ id, status })) },
      tool: { list: async () => [{ name: 'mcp__decision-inbox__ask' }], register: async () => undefined },
      prompt: { submit: async (p: { text: string }) => void submitted.push({ text: p.text, mod }), suggest: async () => undefined, fill: async () => undefined },
      command: { list: async () => [], register: async () => undefined },
      turn: { abort: async () => void (isAborted = true) },
      plugin: { root: join(ROOT, 'claude/mods', mod) as never },
    }
    const fetch = async (url: string) => {
      const body = world.web?.(url)
      return { ok: body !== undefined, status: body === undefined ? 404 : 200, text: typeof body === 'string' ? body : JSON.stringify(body ?? {}), json: body ?? {}, body: JSON.stringify(body ?? {}), headers: {} }
    }
    // Anything a mod only shows (toasts, panes, commands) is there and does nothing.
    const quiet = (name: string) => new Proxy(known[name] ?? {}, { get: (t, k) => (k in t ? t[k as string] : async () => undefined) })
    return new Proxy({}, { get: (_, k) => (k === 'fetch' ? fetch : k === 'http' ? { fetch } : k === 'plugin' ? known.plugin : quiet(String(k))) })
  }

  const mods = world.mods ?? BUNDLE
  const $ = Object.fromEntries(mods.map(m => [m, engine(m)]))
  for (const mod of mods) {
    const dir = join(ROOT, 'claude/mods', mod)
    const entry = (JSON.parse(fs.readFileSync(join(dir, 'hooks/hooks.json'), 'utf8')) as { modules?: string[] }).modules?.[0]
    if (entry === undefined) continue
    const { register } = (await import(`${join(dir, 'hooks', entry)}?${++loads}`)) as { register: (on: unknown, options: unknown) => void }
    const config = Object.entries(manifest(`claude/mods/${mod}/.claude-plugin/plugin.json`).userConfig ?? {}).map(([k, c]) => [k, c.default])
    register(
      (event: string, a: unknown, b?: unknown) => {
        const hook: Hook = { mod, event, run: (typeof a === 'function' ? a : b) as never, ...(typeof a === 'function' ? {} : { match: a as Record<string, unknown> }) }
        hooks.push(hook)
        return { catch: (f: never) => void (hook.rescue = f) }
      },
      { ...Object.fromEntries(config), ...world.options?.[mod] },
    )
  }

  /** Every mod that listens for this, one inside the other, and `end` in the middle: what Claude Code itself does. */
  const fire = async (event: string, e: Record<string, unknown>, end: (e: never) => unknown): Promise<unknown> => {
    const list = hooks.filter(h => h.event === event && Object.entries(h.match ?? {}).every(([k, want]) => matches(want, e[k])))
    const from = (i: number): Next => {
      const next = (async (x: unknown) => {
        next.called = true
        const h = list[i]
        if (!h) return end(x as never)
        const inner = from(i + 1)
        try {
          return await h.run($[h.mod], x, inner)
        } catch (error) {
          if (!h.rescue) throw error
          inner.error = error as Error
          return await h.rescue($[h.mod], x, inner)
        }
      }) as Next
      next.called = false
      return next
    }
    return from(0)(e)
  }

  const bash = (command: string): Result => {
    const out = world.shell?.(command)
    if (out) return out
    const r = spawnSync('bash', ['-c', command], { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: home }, timeout: 20_000 })
    const text = `${r.stdout}${r.stderr}`
    return r.status === 0 ? { text } : { text: `Exit code ${r.status}\n${text}`, isError: true }
  }
  const run = (c: Call): Result => {
    const path = c.file_path as string
    if (c.tool === 'Write') return put(path, c.content as string), { text: 'ok' }
    if (c.tool === 'Edit') {
      const was = fs.readFileSync(path, 'utf8')
      if (!was.includes(c.old_string as string)) return { text: 'String to replace not found', isError: true }
      return put(path, was.replace(c.old_string as string, () => c.new_string as string)), { text: 'ok' }
    }
    return c.tool === 'Bash' ? bash(c.command as string) : { text: 'ok' }
  }

  const s = {
    root,
    home,
    submitted,
    asked,
    git: (...args: string[]) => git(...args).stdout,
    read: (name: string) => (fs.existsSync(join(root, name)) ? fs.readFileSync(join(root, name), 'utf8') : undefined),
    wait: (ms: number) => void (now += ms),
    get isAborted() {
      return isAborted
    },
    /** Runs what the mods put off for later. */
    later: async () => {
      for (const f of [...timers]) if (timers.delete(f)) await f()
      await Bun.sleep(20) // mods start work in a timer without waiting for it
    },
    /** One request of the agent to its model that comes back with these calls. */
    act: async (calls: Call[], agentId?: string): Promise<Result[]> => {
      const who = agentId === undefined ? {} : { agentId }
      for (const h of hooks.filter(h => h.event === 'turn.step')) for await (const _ of h.run($[h.mod], { model: 'claude-next-1', turnId: 't1', index: step++, ...who }, async function* () {}) as AsyncGenerator) void _
      now += 1000
      const done: Result[] = []
      for (const c of calls) done.push((await fire('tool.call', { tool_use_id: `u${step}-${done.length}`, ...c, ...who }, e => run(e))) as Result)
      return done
    },
    bash: async (command: string, agentId?: string) => (await s.act([{ tool: 'Bash', command }], agentId))[0] as Result,
    write: async (name: string, content: string, agentId?: string) => (await s.act([{ tool: 'Write', file_path: join(root, name), content }], agentId))[0] as Result,
    edit: async (name: string, old_string: string, new_string: string, agentId?: string) => (await s.act([{ tool: 'Edit', file_path: join(root, name), old_string, new_string }], agentId))[0] as Result,
    /** A message that starts a turn. `kind`: composer is the person at the keyboard, sdk is `claude -p` with nobody there. */
    say: async (text: string, origin: Record<string, unknown> = { kind: 'composer' }) => {
      isAborted = false
      const e = (await fire('prompt.submit', { text, origin }, x => x)) as { context?: string[] }
      await fire('turn.start', { turnId: 't1', text }, () => undefined)
      return e.context ?? []
    },
    command: async (name: string, args: string, kind = 'composer') => (await fire('command.run', { command: name, args, origin: { kind } }, () => ({ text: '' }))) as { text: string; context?: string[] },
    /** What a new subagent is told. */
    spawn: async (prompt: string, description = 'do it') => {
      const agentId = `a${agents.size + 1}`
      let told = prompt
      const input = { tool: 'Agent', prompt, description, subagent_type: 'general-purpose', tool_use_id: `s${agentId}` }
      const ran = (await fire('tool.call', input, async () => {
        await fire('agent.spawn', { ...input, subagentType: 'general-purpose' }, (e: { prompt: string }) => ((told = e.prompt), agents.set(agentId, 'running'), { agentId, model: 'claude-next-1' }))
        await fire('turn.start', { agentId, text: told }, () => undefined)
        return { text: 'started' }
      })) as Result
      return { id: agentId, told, ran }
    },
    /** The agent ends its turn with this message. Answers what it is sent back with, or undefined when it may stop. */
    stop: async (message: string, isActive = false, agentId?: string): Promise<string | undefined> => {
      const e = { last_assistant_message: message, stop_hook_active: isActive, background_tasks: [], ...(agentId === undefined ? {} : { agent_id: agentId }) }
      const r = (await fire(agentId === undefined ? 'classic.Stop' : 'classic.SubagentStop', e, () => ({}))) as { block?: string }
      if (r.block === undefined) await fire('turn.complete', { turnId: 't1', answer: message, ...(agentId === undefined ? {} : { agentId }) }, () => undefined)
      return r.block
    },
    close: () => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }),
  }
  await fire('session.start', { source: 'startup' }, () => undefined)
  return s
}
export type Session = Awaited<ReturnType<typeof open>>
