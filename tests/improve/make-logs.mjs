// Writes Claude Code transcripts from a short description, for testing /ystack-improve without anyone's real sessions.
//
//   node make-logs.mjs <spec.json> <folder>
//
// The folder gets work/<project> (the checkout) and home/.claude (transcripts, skills, CLAUDE.md).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

export function makeLogs(spec, folder) {
  const root = join(resolve(folder), 'work', spec.project.name)
  const home = join(resolve(folder), 'home', '.claude')
  mkdirSync(root, { recursive: true })
  for (const [path, text] of Object.entries(spec.project.files ?? {})) put(join(root, path), text)
  if (spec.project.claudeMd) put(join(root, 'CLAUDE.md'), spec.project.claudeMd)
  if (spec.homeClaudeMd) put(join(home, 'CLAUDE.md'), spec.homeClaudeMd)
  for (const s of spec.project.skills ?? []) put(join(root, '.claude', 'skills', s.name, 'SKILL.md'), `---\nname: ${s.name}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}\n`)
  // `from` keeps the ids of two projects in one folder apart.
  const from = spec.from ?? 0
  let n = from * 10_000
  const id = () => `${String(++n).padStart(8, '0')}-0000-4000-8000-000000000000`
  spec.sessions.forEach((session, i) => {
    const sessionId = `${(0xa0000000 + (from + i) * 7919).toString(16)}-1111-4111-8111-${String(from + i).padStart(12, '0')}`
    let at = Date.parse(session.date)
    let size = 18_000
    const rows = []
    const base = () => ({ parentUuid: rows.at(-1)?.uuid ?? null, isSidechain: false, userType: 'external', entrypoint: session.entrypoint ?? 'cli', cwd: root, sessionId, version: '2.1.350', gitBranch: session.branch ?? 'main', uuid: id(), timestamp: new Date((at += 20_000)).toISOString() })
    const user = (content, more = {}) => rows.push({ ...base(), type: 'user', message: { role: 'user', content }, ...more })
    const assistant = (block, out) => rows.push({ ...base(), type: 'assistant', message: { id: `msg_${id()}`, model: session.model ?? spec.model ?? 'claude-opus-5-6', role: 'assistant', type: 'message', content: [block], stop_reason: block.type === 'text' ? 'end_turn' : 'tool_use', usage: { input_tokens: 3, cache_creation_input_tokens: 900, cache_read_input_tokens: (size += 900), output_tokens: out } } })
    const call = (name, input, out, isError, minutes = 0) => {
      const tool = `toolu_${id()}`
      assistant({ type: 'tool_use', id: tool, name, input }, 220)
      at += minutes * 60_000
      user([{ type: 'tool_result', tool_use_id: tool, content: out ?? '', ...(isError ? { is_error: true } : {}) }])
    }
    for (const turn of session.turns) {
      user(turn.you, session.entrypoint ? { promptSource: 'sdk' } : { origin: { kind: 'human' } })
      for (const s of turn.steps ?? []) {
        if (s.say !== undefined) assistant({ type: 'text', text: s.say }, 160)
        else if (s.bash !== undefined) call('Bash', { command: s.bash }, s.out, s.error, s.minutes)
        else if (s.edit !== undefined) call('Edit', { file_path: join(root, s.edit), old_string: s.old ?? '', new_string: s.new ?? '' }, 'The file has been updated.')
        else if (s.write !== undefined) call('Write', { file_path: join(root, s.write), content: s.content ?? '' }, 'File created.')
        else if (s.read !== undefined) call('Read', { file_path: join(root, s.read) }, s.out)
        else if (s.skill !== undefined) call('Skill', { skill: s.skill }, 'Launching skill')
        else if (s.refused !== undefined) call('Bash', { command: s.refused }, `The user doesn't want to proceed with this tool use. The tool use was rejected.${s.why ? ` To tell you how to proceed, the user said:\n${s.why}` : ''}`, true)
      }
      if (turn.interrupted) user([{ type: 'text', text: '[Request interrupted by user]' }])
    }
    put(join(home, 'projects', root.replace(/[^A-Za-z0-9]/g, '-'), `${sessionId}.jsonl`), `${rows.map(r => JSON.stringify(r)).join('\n')}\n`)
  })
  return { root, logs: join(home, 'projects'), home }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(makeLogs(JSON.parse(readFileSync(process.argv[2], 'utf8')), process.argv[3]))
