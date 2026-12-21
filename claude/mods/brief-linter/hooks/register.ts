import type { EngineInterface, Register } from 'claude-code'

import { agentBody, footer, kindOf, missing } from './lint.ts'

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

export const register: Register = on => {
  on('agent.spawn', async ($, e, next) => {
    if (e.fork || e.resume !== undefined) return next(e)
    const hasInbox = (await $.tool.list()).some(t => t.name === 'mcp__decision-inbox__ask')
    const reqs = missing(e.prompt, kindOf(e.subagentType), hasInbox, await agentRules($, e.subagentType).catch(() => ''))
    if (reqs.length === 0) return next(e)

    const spawned = await next({ ...e, prompt: e.prompt + footer(reqs) })
    if (spawned.deny === undefined) $.ui.toast(`brief-linter: added ${reqs.map(r => r.id).join(', ')} to "${e.description}"`)
    return spawned
  }).catch(($, e, next) => next(e)) // a lint bug never blocks a dispatch
}
