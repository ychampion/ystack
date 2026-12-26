import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { LaneRow, LanesView, YardView } from '../types'
import { laneEnv } from './env.ts'
import {
  type SessionRecord,
  baseName,
  claim,
  claimNote,
  classifyGit,
  conflictNote,
  decideGit,
  dirOf,
  isLive,
  laneId,
  liveClaims,
  normPath,
  relPath,
  repoHash,
  sessionLabel,
  sessionOf,
  whoHas,
} from './lanes.ts'
import { MAKES_MIGRATION, MIGRATIONS, changedFiles, isMigration, migrationNote, otherMigrations } from './migrations.ts'
import { reap } from './reap.ts'
import { describeRow, removeTree, sizes, yard, yardText } from './yard.ts'

const PANE = 'lanes'
const YARD = 'lanes-yard'
const view = atom({ plugin: 'lanes', key: 'view' } as const, { repo: '', sessions: [] } as LanesView, { shape: 'view-1' })
const yardView = atom({ plugin: 'lanes', key: 'yard' } as const, { rows: [], ticked: [], note: '', now: 0 } as YardView, { shape: 'yard-1' })

type RepoInfo = { repoId: string; worktree: string; branch: string }
const repos = new Map<string, { info?: RepoInfo; at: number }>() // folder -> repo, cached
const mine = new Map<string, SessionRecord>() // repoId -> this session's record
const peers = new Map<string, { at: number; records: SessionRecord[] }>() // repoId -> every record, cached
const warnedGit = new Map<string, number>()
const warnedConflict = new Set<string>()
let base = ''
let sessionId = ''
let label = ''
let rootRepo: RepoInfo | undefined
let lastBeat = 0
let lastNoticeCheck = 0
let seenNoticeAt = 0

async function lanesDir($: EngineInterface): Promise<string> {
  if (!base) base = `${((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')}/.claude/lanes`
  return base
}
async function myId($: EngineInterface): Promise<string> {
  if (!sessionId) sessionId = await $.session.id()
  return sessionId
}

async function repoOf($: EngineInterface, dir: string): Promise<RepoInfo | undefined> {
  const key = normPath(dir)
  const now = await $.clock.now()
  const hit = repos.get(key)
  if (hit && now - hit.at < 5 * 60_000) return hit.info
  const r = await $.process
    .run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel', '--abbrev-ref', 'HEAD'], { cwd: dir, timeoutMs: 5000 })
    .catch(() => undefined)
  const [common, top, branch] = r && r.exitCode === 0 ? r.stdout.trim().split(/\r?\n/) : []
  const info = common && top ? { repoId: repoHash(common), worktree: normPath(top), branch: branch ?? '' } : undefined
  repos.set(key, { info, at: now })
  return info
}

async function records($: EngineInterface, repoId: string, isFresh = false): Promise<SessionRecord[]> {
  const now = await $.clock.now()
  const hit = peers.get(repoId)
  if (!isFresh && hit && now - hit.at < 15_000) return hit.records
  const dir = `${await lanesDir($)}/${repoId}`
  const out: SessionRecord[] = []
  for (const f of await $.fs.list(dir).catch(() => [])) {
    if (f.kind !== 'file' || !f.name.endsWith('.json') || f.name.startsWith('notice-')) continue
    const text = await $.fs.read(`${dir}/${f.name}`).catch(() => undefined)
    try {
      if (typeof text === 'string') out.push(JSON.parse(text) as SessionRecord)
    } catch {
      // a half-written file: skip it this time
    }
  }
  peers.set(repoId, { at: now, records: out })
  return out
}

/** My lane's record for a repo: the main loop's, or a subagent's own (agent), which may sit in another worktree. */
async function myRecord($: EngineInterface, info: RepoInfo, agent?: string): Promise<SessionRecord> {
  const now = await $.clock.now()
  const id = laneId(await myId($), agent)
  const have = mine.get(`${id}|${info.repoId}`)
  const rec: SessionRecord = have
    ? { ...have, label, worktree: info.worktree, branch: info.branch }
    : { sessionId: id, label, repoId: info.repoId, worktree: info.worktree, branch: info.branch, lastActive: now, files: {}, ...(agent ? { agent } : {}) }
  return rec
}
async function save($: EngineInterface, rec: SessionRecord) {
  mine.set(`${rec.sessionId}|${rec.repoId}`, rec)
  await $.fs.write(`${await lanesDir($)}/${rec.repoId}/${rec.sessionId}.json`, JSON.stringify(rec)).catch(() => undefined)
}

async function heartbeat($: EngineInterface) {
  const now = await $.clock.now()
  if (now - lastBeat < 60_000) return
  lastBeat = now
  for (const rec of mine.values()) await save($, { ...rec, label, lastActive: now })
}

// Notices: one file per (to, from) pair, written only by the sender, so no two sessions write one file.
async function sendNotice($: EngineInterface, repoId: string, to: string, text: string) {
  const from = await myId($)
  const path = `${await lanesDir($)}/${repoId}/notice-${to}-${from}.json`
  const prev = await $.fs.read(path).catch(() => undefined)
  let list: { at: number; text: string }[] = []
  try {
    if (typeof prev === 'string') list = JSON.parse(prev) as typeof list
  } catch {
    list = []
  }
  await $.fs.write(path, JSON.stringify([...list.slice(-19), { at: await $.clock.now(), text }])).catch(() => undefined)
}
async function takeNotices($: EngineInterface): Promise<string[]> {
  const now = await $.clock.now()
  if (now - lastNoticeCheck < 20_000 || mine.size === 0) return []
  lastNoticeCheck = now
  const me = await myId($)
  const out: string[] = []
  let newest = seenNoticeAt
  for (const repoId of new Set([...mine.values()].map(r => r.repoId))) {
    const dir = `${await lanesDir($)}/${repoId}`
    for (const f of await $.fs.list(dir).catch(() => [])) {
      if (!f.name.startsWith(`notice-${me}-`)) continue
      const text = await $.fs.read(`${dir}/${f.name}`).catch(() => undefined)
      try {
        for (const n of typeof text === 'string' ? (JSON.parse(text) as { at: number; text: string }[]) : [])
          if (n.at > seenNoticeAt) {
            out.push(n.text)
            // Told by the other side: don't say it again when this side next touches a migration.
            if (n.text.includes(MIGRATIONS)) warnedConflict.add(`${me}|${f.name.slice(`notice-${me}-`.length, -5)}|migrations`)
            newest = Math.max(newest, n.at)
          }
      } catch {
        // skip
      }
    }
  }
  seenNoticeAt = newest
  return out
}

async function refreshView($: EngineInterface) {
  if (!rootRepo) return
  const now = await $.clock.now()
  const me = await myId($)
  const rows: LaneRow[] = (await records($, rootRepo.repoId, true))
    .filter(r => isLive(r, now))
    .map(r => ({ label: r.label, branch: r.branch, worktree: r.worktree, files: liveClaims(r, now), isMe: sessionOf(r.sessionId) === me }))
  await update($, view, () => ({ repo: rootRepo ? baseName(rootRepo.worktree) : '', sessions: rows }))
}

/** The first migration two worktrees both touch, told once per pair: a note for this lane, a notice for the other. */
async function warnMigration($: EngineInterface, info: RepoInfo, rel: string, agent: string | undefined): Promise<string[]> {
  const me = laneId(await myId($), agent)
  const own = [...mine.values()].filter(r => r.repoId === info.repoId)
  const all = [...(await records($, info.repoId)).filter(r => !own.some(o => o.sessionId === r.sessionId)), ...own]
  const notes: string[] = []
  for (const { lane, file } of otherMigrations(all, { sessionId: me, worktree: info.worktree }, await $.clock.now())) {
    const key = `${me}|${lane.sessionId}|migrations`
    if (warnedConflict.has(key)) continue
    warnedConflict.add(key)
    notes.push(migrationNote(lane, file, rel))
    const mineNow = mine.get(`${me}|${info.repoId}`)
    if (mineNow && sessionOf(lane.sessionId) !== sessionOf(me)) await sendNotice($, info.repoId, sessionOf(lane.sessionId), migrationNote(mineNow, rel, file))
  }
  return notes
}

/** After a command that writes migrations itself: claims the new ones, as an edit would, and warns. */
async function claimMade($: EngineInterface, agent: string | undefined, now: number): Promise<string[]> {
  const info = await repoOf($, await $.session.cwd())
  if (!info) return []
  const st = await $.process.run(['git', '--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'], { cwd: info.worktree, timeoutMs: 10_000 }).catch(() => undefined)
  const made = st?.exitCode === 0 ? changedFiles(st.stdout).filter(isMigration) : []
  for (const rel of made.slice(0, 20)) await save($, claim(await myRecord($, info, agent), rel, now))
  return made[0] === undefined ? [] : warnMigration($, info, made[0], agent)
}

async function homeDir($: EngineInterface): Promise<string> {
  return (await lanesDir($)).replace(/\/\.claude\/lanes$/, '')
}

async function openYard($: EngineInterface): Promise<string> {
  const here = await $.session.root()
  const recs = rootRepo ? await records($, rootRepo.repoId, true) : []
  const rows = await yard($, here, await homeDir($), recs, await myId($))
  if (!rows) return 'This folder is not in a git repo.'
  const now = await $.clock.now()
  const known = await sizes($, rows.filter(r => r.why.length === 0).map(r => r.path))
  const all = rows.map(r => ({ ...r, ...(known.has(r.path) ? { size: known.get(r.path) as number } : {}) }))
  await update($, yardView, () => ({ rows: all, ticked: [], note: '', now }))
  return yardText(all, now, (await $.env.get('OS')) !== 'Windows_NT' && (await $.fs.exists('/System/Library').catch(() => false)))
}

async function clearYard($: EngineInterface, paths: string[]): Promise<string> {
  const here = await $.session.root()
  const home = await homeDir($)
  const me = await myId($)
  const said: string[] = []
  for (const p of paths) said.push(await removeTree($, p, here, home, rootRepo ? await records($, rootRepo.repoId, true) : [], me))
  const note = said.join('\n')
  const gone = new Set(paths.filter((_p, i) => !/: (kept|could|git would)/.test(said[i] ?? '')))
  await update($, yardView, v => ({ ...v, rows: v.rows.filter(r => !gone.has(r.path)), ticked: [], note }))
  return note
}

export const register: Register = (on, options) => {
  const isBlocking = options.block === true
  const hasMigrations = options.migrations === true
  const hasTools = options.worktreeTools === true

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'lanes',
      description: 'Show the Claude sessions working in this repo, their branches and the files they hold',
      ...(hasTools ? { argumentHint: '[env | yard | yard remove <n>]' } : {}),
    })
    const root = await $.session.root()
    label = sessionLabel(baseName(root))
    seenNoticeAt = await $.clock.now()
    rootRepo = await repoOf($, root)
    if (rootRepo) await save($, await myRecord($, rootRepo))
    await refreshView($)
    $.clock.every(30_000, () => void refreshView($).catch(() => undefined))
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.command && (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !label.includes(':')) {
      label = sessionLabel(baseName(await $.session.root()), e.text)
      lastBeat = 0
    }
    await heartbeat($).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    if (options.reapServers === true && e.reason !== 'unload') await reap($, e.sessionId, e.reason !== 'clear' && e.reason !== 'resume').catch(() => undefined)
    const now = await $.clock.now()
    for (const rec of mine.values()) await save($, { ...rec, files: {}, isEnded: true, lastActive: now })
    mine.clear()
    sessionId = '' // a /clear goes on under a new id
    label = label.replace(/:.*$/, '')
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'lanes' }, async ($, e) => {
    const [verb, what, ...rest] = e.args.trim().split(/\s+/)
    if (hasTools && verb === 'env') return { text: await laneEnv($, await $.session.root()) }
    if (hasTools && verb === 'yard' && what === 'remove') {
      if (e.origin.kind !== 'composer' && e.origin.kind !== 'bridge' && e.origin.kind !== 'sdk') return { text: 'Only you can remove worktrees: type the command yourself.' }
      const v = await read($, yardView)
      // Numbers belong to a list the person has seen; without one, show it.
      if (v.rows.length === 0) return { text: await openYard($) }
      const picked = rest.map(n => v.rows[Number(n) - 1])
      if (picked.length === 0 || picked.some(r => !r)) return { text: 'Give the numbers from /lanes yard, such as /lanes yard remove 1 2.' }
      return { text: await clearYard($, picked.flatMap(r => (r ? [r.path] : []))) }
    }
    if (hasTools && verb === 'yard') {
      const text = await openYard($)
      if ((await read($, yardView)).rows.length > 0) await $.ui.open({ id: YARD, title: 'Worktrees' })
      return { text }
    }
    await refreshView($)
    await $.ui.open({ id: PANE, title: 'Lanes' })
    const n = (await read($, view)).sessions.length
    return { text: rootRepo ? `${n} session${n === 1 ? '' : 's'} in this repo; the pane lists them.` : 'This folder is not a git repo, so there are no lanes to show.' }
  })

  on('tool.call', async ($, e, next) => {
    const now = await $.clock.now()
    const notes: string[] = []
    // A long autonomous turn sends no prompts: its tool calls are what keep it counted as live.
    await heartbeat($).catch(() => undefined)

    if (e.tool === 'Edit' || e.tool === 'Write') {
      const info = await repoOf($, dirOf(e.file_path))
      const rel = info ? relPath(e.file_path, info.worktree) : undefined
      if (!info || !rel) return withNotices($, await next(e), notes)
      const me = laneId(await myId($), e.agentId)
      // This session's own lanes (its subagents) are in memory and always current; the disk copy may be 15 s old.
      const own = [...mine.values()].filter(r => r.repoId === info.repoId)
      const all = [...(await records($, info.repoId)).filter(r => !own.some(o => o.sessionId === r.sessionId)), ...own]
      const hit = whoHas(all, { sessionId: me, worktree: info.worktree }, rel, now)
      if (hit.sameTree && isBlocking) return { deny: `${claimNote(hit.sameTree, rel, now)} (Edits to it are blocked while the other session holds it.)` }
      const ran = await next(e)
      if (ran.deny !== undefined || ran.isError === true) return ran
      await save($, claim(await myRecord($, info, e.agentId), rel, now))
      if (hit.sameTree) notes.push(claimNote(hit.sameTree, rel, now))
      for (const o of hit.otherTrees) {
        const key = `${o.sessionId}|${rel}`
        if (warnedConflict.has(key)) continue
        warnedConflict.add(key)
        notes.push(conflictNote(o, rel))
        // Notices are read by a session's main loop: send one to another session, not to this one's own lanes.
        const myRec = mine.get(`${me}|${info.repoId}`)
        if (myRec && sessionOf(o.sessionId) !== sessionOf(me)) await sendNotice($, info.repoId, sessionOf(o.sessionId), conflictNote(myRec, rel))
      }
      if (hasMigrations && isMigration(rel)) notes.push(...(await warnMigration($, info, rel, e.agentId)))
      return withNotices($, ran, notes)
    }

    if (e.tool === 'Bash' || e.tool === 'PowerShell') {
      const isGit = /\bgit\b/.test(e.command)
      const makes = hasMigrations && MAKES_MIGRATION.test(e.command)
      if (!isGit && !makes) return withNotices($, await next(e), notes)
      const risks = isGit ? classifyGit(e.command) : []
      if (risks.length > 0) {
        const root = await $.session.root()
        const info = await repoOf($, root)
        if (info) {
          const me = await myId($)
          const others = (await records($, info.repoId, true)).filter(r => sessionOf(r.sessionId) !== me)
          const d = decideGit(e.command, risks, others, normPath(root), warnedGit, now)
          if (d.deny) return { deny: d.deny }
        }
      }
      const ran = await next(e)
      if (isGit && /\b(checkout|switch)\b/.test(e.command)) repos.clear() // the branch may have moved
      if (makes && ran.deny === undefined) notes.push(...(await claimMade($, e.agentId, now)))
      return withNotices($, ran, notes)
    }

    return withNotices($, await next(e), notes)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const v = await read($, view)
    if (e.props.hasSurvey || v.sessions.length < 2) return next(e)
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>lanes: {v.sessions.length} sessions in this repo (/lanes)</Text>
  })

  on('ui.render', { component: 'Pane', requestId: YARD }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const v = await read($, yardView)
    const free = v.rows.filter(r => r.why.length === 0)
    const toggle = (path: string) => update($, yardView, s => ({ ...s, ticked: s.ticked.includes(path) ? s.ticked.filter(p => p !== path) : [...s.ticked, path] }))
    return (
      <Box flexDirection="column">
        {free.length === 0 && <Text dimColor>No worktree can go: each holds something that is nowhere else, or is in use.</Text>}
        {free.map(r => (
          <Button key={`tick-${r.path}`} plain onPress={() => void toggle(r.path)}>
            {v.ticked.includes(r.path) ? '[x]' : '[ ]'} {baseName(r.path)} <Text dimColor>{`${r.branch}, ${describeRow(r, v.now)}`}</Text>
          </Button>
        ))}
        {v.ticked.length > 0 && (
          <Button key="remove" onPress={() => void clearYard($, v.ticked)}>
            {`Move ${v.ticked.length} to the trash`}
          </Button>
        )}
        {v.note !== '' && <Text>{v.note}</Text>}
        {v.rows
          .filter(r => r.why.length > 0)
          .map(r => (
            <Text dimColor>{`stays: ${baseName(r.path)} (${r.branch}): ${r.why.join('; ')}`}</Text>
          ))}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const v = await read($, view)
    return (
      <Box flexDirection="column">
        {v.sessions.length === 0 && <Text dimColor>No active Claude sessions in this repo.</Text>}
        {v.sessions.map((s, i) => (
          <Box flexDirection="column" key={`s-${i}`}>
            <Text bold>
              {s.isMe ? '(this session) ' : ''}
              {s.label}
            </Text>
            <Text dimColor>
              branch {s.branch || '?'} · {s.worktree}
            </Text>
            {s.files.length === 0 ? <Text dimColor>no files held</Text> : s.files.slice(0, 15).map(f => <Text>  {f}</Text>)}
            {s.files.length > 15 && <Text dimColor>  and {s.files.length - 15} more</Text>}
          </Box>
        ))}
      </Box>
    )
  })
}

async function withNotices<T extends { deny?: unknown; context?: readonly string[] }>($: EngineInterface, ran: T, notes: string[]): Promise<T> {
  if (ran.deny !== undefined) return ran
  const all = [...notes, ...(await takeNotices($).catch(() => []))]
  return all.length === 0 ? ran : { ...ran, context: [...(ran.context ?? []), ...all] }
}
