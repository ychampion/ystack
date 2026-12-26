import type { EngineInterface, Register } from 'claude-code'

import { ACCESS, TARGET, accessLacked, accessQuestion, lacksTarget } from './extras.ts'
import { agentBody, footer, kindOf, missing } from './lint.ts'

const INBOX = 'mcp__decision-inbox__ask'
const tasks = new Map<string, string>() // agent id -> what it was sent to do
const raised = new Set<string>() // access gaps already in the inbox this session

/** The instructions of a user or project agent type; '' for built-in and plugin types, which have no file here. */
async function agentRules($: EngineInterface, type: string): Promise<string> {
  if (!/^[\w-]+$/.test(type)) return ''
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  for (const dir of [await $.session.root(), home]) {
    if (!dir) continue
    const path = `${dir.replace(/\\/g, '/')}/.claude/agents/${type}.md`
    if (!(await $.fs.exists(path).catch(() => false))) continue
    const text = await $.fs.read(path).catch(() => undefined)
    if (typeof text === 'string') return agentBody(text)
  }
  return ''
}

export const register: Register = (on, options) => {
  const isAccessOn = options.accessGap === true
  const isTargetOn = options.target === true

  on('agent.spawn', async ($, e, next) => {
    if (e.fork || e.resume !== undefined) return next(e)
    const hasInbox = (await $.tool.list()).some(t => t.name === INBOX)
    const kind = kindOf(e.subagentType)
    const reqs = missing(e.prompt, kind, hasInbox, await agentRules($, e.subagentType).catch(() => ''))
    if (isAccessOn && kind !== 'skip' && !/access i lacked/i.test(e.prompt)) reqs.push(ACCESS)
    if (isTargetOn && lacksTarget(e.prompt, kind)) reqs.push(TARGET)
    if (reqs.length === 0) return next(e)

    const spawned = await next({ ...e, prompt: e.prompt + footer(reqs) })
    if (spawned.deny === undefined) $.ui.toast(`brief-linter: added ${reqs.map(r => r.id).join(', ')} to "${e.description}"`)
    if (isAccessOn && spawned.agentId !== undefined) tasks.set(spawned.agentId, e.description)
    return spawned
  }).catch(($, e, next) => next(e)) // a lint bug never blocks a dispatch

  if (isAccessOn) {
    on('classic.SubagentStop', async ($, e, next) => {
      const done = await next(e)
      if (done.block !== undefined) return done // another mod sent it back: the report isn't final
      const what = accessLacked(e.last_assistant_message ?? '')
      if (what === undefined || raised.has(what.toLowerCase()) || !(await $.tool.list()).some(t => t.name === INBOX)) return done
      raised.add(what.toLowerCase())
      await $.tool.call({ tool: INBOX, ...accessQuestion(what, tasks.get(e.agent_id) ?? 'a task') } as never)
      return done
    }).catch(($, e, next) => next(e))
  }
}
