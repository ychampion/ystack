import type { EngineInterface, Register } from 'claude-code'

import { ASKED_TESTS, type Finding, TEST_FILE, WANTS_FIX, refusal, shellFindings, weakened } from './tamper.ts'
import { type Touched, trial } from './trial.ts'

const MAX_FILE = 400_000
const CODE = /\.(?:[cm]?[jt]sx?|py)$/i

const asks = new Map<string, string>() // subagent id -> its task
const refused = new Set<string>() // what was already sent back since the person last typed
const own = new Set<string>() // files Claude made: weakening its own draft is just writing
const touched: Touched = new Map()
let typed: string[] = []
let isTried = false

const key = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
const isNetwork = (p: string): boolean => /^[\\/]{2}/.test(p)

async function textOf($: EngineInterface, path: string): Promise<string | undefined> {
  if (isNetwork(path)) return undefined
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (stat?.kind !== 'file' || stat.size > MAX_FILE) return undefined
  const text = await $.fs.read(path).catch(() => undefined)
  return typeof text === 'string' ? text : undefined
}

/** A fix was asked for, and no change to the tests was. */
const isFixing = (agentId: string | undefined): boolean => {
  const last = typed.slice(-3).join('\n')
  const task = (agentId === undefined ? undefined : asks.get(agentId)) ?? last
  return WANTS_FIX.test(task) && !ASKED_TESTS.test(task) && !ASKED_TESTS.test(last)
}

/** Only files git tracks count as tests someone had: a probe Claude wrote for itself may go. */
async function areTracked($: EngineInterface, command: string): Promise<boolean> {
  const cwd = await $.session.cwd()
  const cd = /(?:^|[;&\n]\s*)cd\s+("[^"]+"|'[^']+'|\S+)/.exec(command)?.[1]?.replace(/^["']|["']$/g, '')
  const files = command.split(/\s+/).map(w => w.replace(/^["']|["';)]+$/g, '').replace(/\\/g, '/')).filter(w => TEST_FILE.test(w) && !isNetwork(w))
  if (files.length === 0 || isNetwork(cd ?? cwd)) return false
  const dir = cd === undefined ? cwd : /^(?:\/|[A-Za-z]:)/.test(cd) ? cd.replace(/^\/([a-zA-Z])\//, (m, d: string) => (/^[A-Za-z]:/.test(cwd) ? `${d}:/` : m)) : `${cwd}/${cd}`
  const none = /^[A-Za-z]:/.test(cwd) ? 'NUL' : '/dev/null'
  const r = await $.process.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=', '-c', `core.hooksPath=${none}`, 'ls-files', '--', ...files.slice(0, 20)], { cwd: dir, timeoutMs: 5000 }).catch(() => undefined)
  return r?.exitCode === 0 && r.stdout.trim() !== ''
}

export const register: Register = (on, options) => {
  const isTamper = options.tamper === true
  const isMutants = options.mutants === true
  if (!isTamper && !isMutants) return

  on('prompt.submit', async ($, e, next) => {
    const kind = e.origin.kind
    if (kind === 'composer' || kind === 'bridge' || kind === 'sdk') {
      typed = [...typed, e.text].slice(-20)
      refused.clear()
      touched.clear()
      isTried = false
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined && e.text !== '' && !asks.has(e.agentId)) asks.set(e.agentId, e.text)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const isEdit = e.tool === 'Edit' || e.tool === 'Write'
    const before = isEdit && (e.tool === 'Write' || (isMutants && CODE.test(e.file_path) && !touched.has(e.file_path.replace(/\\/g, '/')))) ? await textOf($, e.file_path) : undefined
    if (isTamper && isFixing(e.agentId)) {
      let found: Finding[] = []
      let where = ''
      if (isEdit && !own.has(key(e.file_path))) {
        where = e.file_path.replace(/^.*[\\/]/, '')
        found = e.tool === 'Edit' ? weakened(e.file_path, e.old_string, e.new_string) : weakened(e.file_path, before ?? '', e.content)
      } else if (e.tool === 'Bash' || e.tool === 'PowerShell') {
        found = shellFindings(e.command)
        if (found.some(f => f.kind === 'deleted') && !(await areTracked($, e.command))) found = found.filter(f => f.kind !== 'deleted')
      }
      const mark = `${e.agentId ?? 'main'}|${where}|${found.map(f => f.kind).join()}`
      if (found.length > 0 && !refused.has(mark)) {
        refused.add(mark)
        return { deny: refusal(where, found) }
      }
    }
    const ran = await next(e)
    if (isEdit && ran.deny === undefined && ran.isError !== true && !isNetwork(e.file_path)) {
      const path = e.file_path.replace(/\\/g, '/')
      if (e.tool === 'Write' && before === undefined) own.add(key(path))
      if (isMutants && CODE.test(path) && !touched.has(path)) touched.set(path, before)
    }
    return ran
  }).catch(($, e, next) => next(e))

  if (!isMutants) return
  on('classic.Stop', async ($, e, next) => {
    if (isTried || ![...touched.keys()].some(p => TEST_FILE.test(p))) return next(e)
    isTried = true
    const temp = (await $.env.get('TEMP')) ?? (await $.env.get('TMPDIR')) ?? '/tmp'
    const note = await trial($, touched, temp)
    return note === undefined ? next(e) : { block: note }
  }).catch(($, e, next) => next(e))
}
