import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { GateView, LiveView } from '../types'
import {
  CHECK_CMD,
  CLAIM,
  CODE_FILE,
  DOC_FILE,
  MANIFESTS,
  type Manifest,
  dirOf,
  failureLines,
  norm,
  planRun,
  resolved,
  suggestCheck,
} from './detect.ts'
import { HANDOFF, LESSON, handoffBlock, judgePrompt, parseVerdict } from './handoff.ts'
import { runbookPrompt, startsWith } from './runbook.ts'
import { clashNote, isChanging, isLookOnly, limitOf, outside } from './scope.ts'

const PANE = 'live-tests'
const DEBOUNCE_MS = 5000
const RUN_TIMEOUT_MS = 180_000

const live = atom({ plugin: 'verify', key: 'live' } as const, { status: 'idle', label: '', root: '', lines: [], at: 0 } as LiveView, {
  shape: 'live-1',
})
const gate = atom({ plugin: 'verify', key: 'gate' } as const, { edits: 0, checks: 0, files: [] } as GateView, { shape: 'gate-1' })
const isOff = atom({ plugin: 'verify', key: 'isOff' } as const, false)

// Per model loop ('main' or a subagent id): edits since the loop's task began, checks since its last edit.
type Loop = { files: Set<string>; checksSinceEdit: number; liveAfterEdit: 'none' | 'pass' | 'fail' }
const loops = new Map<string, Loop>()
const loopOf = (key: string): Loop => {
  let l = loops.get(key)
  if (!l) loops.set(key, (l = { files: new Set(), checksSinceEdit: 0, liveAfterEdit: 'none' }))
  return l
}

// Live runs, one per project root.
type Root = { timer?: Timer; isRunning: boolean; isPending: boolean; files: Set<string>; owners: Set<string>; lastSig: string; wasFailing: boolean }
const roots = new Map<string, Root>()
const notes = new Map<string, string[]>() // loop -> notes for its next tool result
const tracked = new Map<string, { at: number; files: string[] }>()

// Running a project's tests executes its own scripts with no permission prompt, so it is opt-in:
// the liveTests setting, or /live-tests on for this session. Only projects inside the session's folder.
let isLiveOn = false

// Handoff gate: at most one block per request from the person (the main thread only: $.model.fork reads its transcript).
let handoffBlocks = 0
const handoffLog: { at: number; missing: string }[] = []

// What the person typed lately, whether this request changed anything, and whether a scope clash was already named.
let typed: string[] = []
let hasActed = false
let isClashTold = false
let isRunbookOffered = false

async function handoffReason($: EngineInterface, lastText: string): Promise<string | undefined> {
  if (handoffBlocks >= 1 || !HANDOFF.test(lastText)) return undefined
  // A review or a question that changed nothing hands nothing over; "no diff" is its right result.
  if (!hasActed && isLookOnly(typed.at(-1) ?? '')) return undefined
  const r = await $.model.fork({ prompt: judgePrompt(lastText), effort: 'medium' }).catch(() => undefined)
  if (!r || !r.isAnswered) return undefined
  const v = parseVerdict(r.text)
  if (v.kind !== 'unverified') return undefined
  handoffBlocks += 1
  handoffLog.push({ at: await $.clock.now(), missing: v.missing })
  $.ui.toast('verify: sent back to run your path before saying it works', { timeoutMs: 5000 })
  return handoffBlock(v.missing)
}

/** The clash between the person's limit and a check that needs more, once per request: a loop would only burn time. */
function clash(output: string): string | undefined {
  if (isClashTold || !hasActed) return undefined
  const limit = limitOf(typed)
  const file = limit === undefined ? undefined : outside(limit, output)
  if (limit === undefined || file === undefined) return undefined
  isClashTold = true
  return clashNote(limit, file)
}

/** One line, once per repo: a session in which Claude learns to start and test this app. */
async function offerRunbook($: EngineInterface): Promise<void> {
  if (isRunbookOffered || !hasActed) return
  isRunbookOffered = true
  const root = norm(await $.session.root())
  const key = `runbook:${root.toLowerCase()}`
  if ((await $.store.get(key)) === true || !(await $.fs.exists(`${root}/.git`))) return
  const skills = await $.fs.list(`${root}/.claude/skills`).catch(() => [])
  if (skills.some(s => s.name.startsWith('verify'))) return
  const pkg = await $.fs.read(`${root}/package.json`).catch(() => undefined)
  const names = new Set((await $.fs.list(root)).map(f => f.name))
  const how = startsWith(typeof pkg === 'string' ? pkg : undefined, names)
  if (how === undefined) return
  await $.store.set(key, true)
  const app = root.replace(/^.*\//, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  $.ui.toast(`verify: this app can be started (${how}), but Claude has no notes on testing it end to end. Press Enter on the suggestion to have it learn.`, { timeoutMs: 12_000 })
  void $.prompt.suggest({ text: runbookPrompt(app) })
}

const say = (loop: string, text: string) => notes.set(loop, [...(notes.get(loop) ?? []), text])

async function findRoot($: EngineInterface, file: string): Promise<{ root: string; manifest: Manifest } | undefined> {
  let dir = dirOf(file)
  for (let i = 0; i < 12 && dir.length > 2; i++) {
    for (const m of MANIFESTS) if (await $.fs.exists(`${dir}/${m}`)) return { root: dir, manifest: m }
    const up = dirOf(dir)
    if (up === dir) break
    dir = up
  }
  return undefined
}

async function trackedFiles($: EngineInterface, root: string): Promise<string[]> {
  const now = await $.clock.now()
  const hit = tracked.get(root)
  if (hit && now - hit.at < 5 * 60_000) return hit.files
  const r = await $.process.run(['git', 'ls-files'], { cwd: root, timeoutMs: 20_000 }).catch(() => undefined)
  const files = r && r.exitCode === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : []
  tracked.set(root, { at: now, files })
  return files
}

/** The Python the project itself uses: its .venv interpreter, else `uv run python` when it has a uv.lock. */
async function projectPython($: EngineInterface, root: string): Promise<string[] | undefined> {
  for (const p of [`${root}/.venv/Scripts/python.exe`, `${root}/.venv/bin/python`]) {
    if (await $.fs.exists(p)) return [p]
  }
  if (await $.fs.exists(`${root}/uv.lock`)) return ['uv', 'run', 'python']
  return undefined
}

async function runLive($: EngineInterface, root: string, manifest: Manifest) {
  const st = roots.get(root)
  if (!st) return
  if (st.isRunning) {
    st.isPending = true
    return
  }
  if (await read($, isOff)) return
  if (await $.fs.exists(`${root}/.claude/live-tests.off`)) return

  const edited = [...st.files]
  const owners = [...st.owners]
  st.files.clear()
  st.owners.clear()
  const packageJson = manifest === 'package.json' ? await $.fs.read(`${root}/package.json`).catch(() => undefined) : undefined
  const plan = planRun({
    manifest,
    packageJson: typeof packageJson === 'string' ? packageJson : undefined,
    edited,
    tracked: await trackedFiles($, root),
    root,
    python: manifest === 'package.json' ? undefined : await projectPython($, root),
  })
  if (!plan) return

  st.isRunning = true
  await update($, live, (v): LiveView => ({ ...v, status: 'running', label: plan.label, root }))
  const started = await $.clock.now()
  const r = await $.process.run(plan.argv, { cwd: root, timeoutMs: RUN_TIMEOUT_MS }).catch((err: unknown) => ({
    exitCode: -1,
    stdout: '',
    stderr: String(err),
  }))
  st.isRunning = false
  const output = `${r.stdout}\n${r.stderr}`
  const isPass = r.exitCode === 0
  const lines = isPass ? [] : failureLines(output)
  const status = r.exitCode === -1 ? 'error' : isPass ? 'pass' : 'fail'
  await update($, live, () => ({ status, label: plan.label, root, lines, at: started }))

  for (const o of owners) loopOf(o).liveAfterEdit = isPass ? 'pass' : status === 'fail' ? 'fail' : loopOf(o).liveAfterEdit
  const sig = lines.join('\n')
  if (status === 'fail' && sig !== st.lastSig) {
    for (const o of owners) say(o, `live-tests: ${plan.label} FAILED after your edits:\n${lines.map(l => `  ${l}`).join('\n')}`)
  } else if (isPass) {
    if (st.wasFailing) for (const o of owners) say(o, `live-tests: ${plan.label} pass again.`)
  }
  st.lastSig = status === 'fail' ? sig : ''
  st.wasFailing = status === 'fail'

  if (st.isPending) {
    st.isPending = false
    void runLive($, root, manifest)
  }
}

async function onEdit($: EngineInterface, loop: string, file: string) {
  if (DOC_FILE.test(file)) return // a handoff or README written after the checks is not unverified code
  const l = loopOf(loop)
  l.files.add(norm(file))
  l.checksSinceEdit = 0
  l.liveAfterEdit = 'none'
  await update($, gate, g => ({ edits: g.edits + 1, checks: 0, files: [...new Set([...g.files, norm(file)])].slice(-50) }))
  if (!isLiveOn || !CODE_FILE.test(file)) return
  const found = await findRoot($, file)
  if (!found) return
  const sessionRoot = resolved(await $.session.root())
  const root = resolved(found.root)
  if (root !== sessionRoot && !root.startsWith(`${sessionRoot}/`)) return
  let st = roots.get(found.root)
  if (!st) roots.set(found.root, (st = { isRunning: false, isPending: false, files: new Set(), owners: new Set(), lastSig: '', wasFailing: false }))
  st.files.add(norm(file))
  st.owners.add(loop)
  st.timer?.cancel()
  st.timer = $.clock.after(DEBOUNCE_MS, () => void runLive($, found.root, found.manifest))
}

function gateReason(loop: string, lastText: string, hint: string): string | undefined {
  const l = loops.get(loop)
  if (!l || l.files.size === 0 || !CLAIM.test(lastText)) return undefined
  if (l.liveAfterEdit === 'fail')
    return 'verify: your reply claims success, but the related tests are failing after your edits (see the live-tests note). Fix them, or say plainly which failures are unrelated and why.'
  if (l.checksSinceEdit > 0 || l.liveAfterEdit === 'pass') return undefined
  const files = [...l.files].slice(0, 5).map(f => f.replace(/^.*\//, '')).join(', ')
  return `verify: you edited ${l.files.size} file(s) (${files}) and claim it works, but ran no check after the last edit. Run ${hint} (or a real run of what changed) and report what it showed, or say plainly that it is unverified.`
}

async function hintFor($: EngineInterface, loop: string): Promise<string> {
  const first = [...(loops.get(loop)?.files ?? [])][0]
  const found = first ? await findRoot($, first) : undefined
  const pkg = found?.manifest === 'package.json' ? await $.fs.read(`${found.root}/package.json`).catch(() => undefined) : undefined
  return `\`${suggestCheck(found?.manifest, typeof pkg === 'string' ? pkg : undefined)}\``
}

export const register: Register = (on, options) => {
  isLiveOn = options.liveTests === true
  const isRunbook = options.offerRunbook === true

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'live-tests', description: 'Live related-test runner: open the pane, or `off` / `on`', argumentHint: '[on|off]' })
    return next(e)
  })

  // The lesson rides every request's system prompt, after the cache boundary.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    return { sections: [...r.sections, { id: 'verify:definition-of-done', text: LESSON, scope: 'session' as const }] }
  })

  on('command.run', { command: 'live-tests' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off' || arg === 'on') {
      isLiveOn = arg === 'on'
      await update($, isOff, () => arg === 'off')
      return { text: `live-tests ${arg} for this session (per project: create or delete .claude/live-tests.off; for every session: the liveTests setting in /config).` }
    }
    await $.ui.open({ id: PANE, title: 'Live tests' })
    return { text: 'Live tests pane opened.' }
  })

  // A new task from the owner starts the main loop's ledger fresh.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') {
      loops.delete('main')
      handoffBlocks = 0
      hasActed = false
      isClashTold = false
      await update($, gate, () => ({ edits: 0, checks: 0, files: [] }))
    }
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge' || e.origin.kind === 'sdk') typed = [...typed, e.text].slice(-5)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const loop = e.agentId ?? 'main'
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    const isShell = e.tool === 'Bash' || e.tool === 'PowerShell'
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit' || (isShell && ran.isReadOnly !== true && isChanging(e.command))) hasActed = true
    if (isShell && CHECK_CMD.test(e.command) && (ran.isError === true || /\b[1-9]\d* fail|\bfail(?:ed|ures?)?:? [1-9]|SyntaxError|Traceback \(most/i.test(ran.text ?? ''))) {
      const note = clash(ran.text ?? '')
      if (note !== undefined) say(loop, note)
    }

    if (ran.isError !== true) {
      if (e.tool === 'Edit' || e.tool === 'Write') await onEdit($, loop, e.file_path)
      else if (e.tool === 'NotebookEdit') await onEdit($, loop, e.notebook_path)
      else if (e.tool === 'Monitor' || ((e.tool === 'Bash' || e.tool === 'PowerShell') && CHECK_CMD.test(e.command))) {
        loopOf(loop).checksSinceEdit += 1
        if (loop === 'main') await update($, gate, g => ({ ...g, checks: g.checks + 1 }))
      }
    } else if ((e.tool === 'Bash' || e.tool === 'PowerShell') && CHECK_CMD.test(e.command)) {
      loopOf(loop).checksSinceEdit += 1 // a failing check is still evidence the model saw
    }

    const pending = notes.get(loop)
    if (!pending || pending.length === 0) return ran
    notes.delete(loop)
    return { ...ran, context: [...(ran.context ?? []), ...pending] }
  })

  on('classic.Stop', async ($, e, next) => {
    if (e.stop_hook_active) return next(e)
    const last = e.last_assistant_message ?? ''
    const reason = gateReason('main', last, await hintFor($, 'main')) ?? (await handoffReason($, last))
    if (reason === undefined && isRunbook) await offerRunbook($).catch(() => undefined)
    return reason ? { block: reason } : next(e)
  }).catch(($, e, next) => next(e))

  on('classic.SubagentStop', async ($, e, next) => {
    if (e.stop_hook_active) return next(e)
    const reason = gateReason(e.agent_id, e.last_assistant_message ?? '', await hintFor($, e.agent_id))
    loops.delete(e.agent_id)
    return reason ? { block: reason } : next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const g = await read($, gate)
    const v = await read($, live)
    const isFailing = v.status === 'fail'
    const isUnchecked = g.edits > 0 && g.checks === 0 && v.status !== 'pass'
    if (e.props.hasSurvey || (!isFailing && !isUnchecked && v.status !== 'running')) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box>
        {isUnchecked && <Text dimColor>verify: {g.edits} edit{g.edits === 1 ? '' : 's'}, no check yet </Text>}
        {v.status === 'running' && <Text dimColor>· running {v.label} </Text>}
        {isFailing && <Text color="error">· ✗ {v.label}: {v.lines.length} failing line{v.lines.length === 1 ? '' : 's'} (/live-tests)</Text>}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const v = await read($, live)
    const off = !isLiveOn || (await read($, isOff))
    return (
      <Box flexDirection="column">
        <Text bold>{off ? 'off (turn on with /live-tests on, or the liveTests setting)' : v.status === 'idle' ? 'waiting for a code edit' : `${v.status} · ${v.label}`}</Text>
        {v.root !== '' && <Text dimColor>{v.root}</Text>}
        {v.lines.map(l => (
          <Text>{l}</Text>
        ))}
      </Box>
    )
  })
}
