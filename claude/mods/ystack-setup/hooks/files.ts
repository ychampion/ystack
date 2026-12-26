// Reading and backing up the user's settings file. The only place that knows where it is.
import type { EngineInterface } from 'claude-code'

import type { Settings } from './items.ts'

export const BOM = '﻿'
export const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

export async function claudeDir($: EngineInterface): Promise<string> {
  const cfg = await $.env.get('CLAUDE_CONFIG_DIR')
  if (cfg) return norm(cfg)
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  return `${norm(home)}/.claude`
}

export async function readOrUndefined($: EngineInterface, path: string): Promise<string | undefined> {
  if (!(await $.fs.exists(path).catch(() => false))) return undefined
  const text = await $.fs.read(path)
  return typeof text === 'string' ? text : undefined
}

/** Settings text without its byte-order mark, parsed; an error when it isn't a JSON object. */
export function parseSettings(raw: string | undefined, where: string): { text?: string; bom: string; settings: Settings; error?: string } {
  if (raw === undefined || raw.trim() === '' || raw.trim() === BOM) return { bom: '', settings: {} }
  const bom = raw.startsWith(BOM) ? BOM : ''
  const text = raw.slice(bom.length)
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { text, bom, settings: {}, error: `${where} is not a JSON object` }
    return { text, bom, settings: parsed as Settings }
  } catch (err) {
    return { text, bom, settings: {}, error: `${where} is not valid JSON (${err instanceof Error ? err.message : String(err)})` }
  }
}

export async function freeBackup($: EngineInterface, file: string, date: string): Promise<string> {
  const base = `${file}.bak-ystack-${date}`
  let path = base
  for (let n = 2; await $.fs.exists(path); n++) path = `${base}-${n}`
  return path
}
