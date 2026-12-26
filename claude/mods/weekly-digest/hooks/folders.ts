// Where the home folder, Claude Code's folder and the session's memory are.

import type { EngineInterface } from 'claude-code'

import type { Place } from './memory.ts'

let home = ''
export async function homeDir($: EngineInterface): Promise<string> {
  if (!home) home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return home
}
export async function configDir($: EngineInterface): Promise<string> {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  return own && own.trim() ? own.trim().replace(/\\/g, '/').replace(/\/+$/, '') : `${await homeDir($)}/.claude`
}
export async function memoryPlace($: EngineInterface): Promise<Place> {
  return { root: await $.session.root(), projects: `${await configDir($)}/projects` }
}
