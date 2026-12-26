// memoryDiff's surface: the weekly word that there is a list, /digest memory, and the pane with a button per item.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { MemoryShown } from '../types'
import { memoryPlace } from './folders.ts'
import { type Answer, type Place, about, headline, listText, settle, weekList } from './memory.ts'

const PANE = 'weekly-digest-memory'
const EMPTY: MemoryShown = { items: [], note: '' }
const memory = atom({ plugin: 'weekly-digest', key: 'memory' } as const, EMPTY, { shape: 'memory-1' })

async function answer($: EngineInterface, place: Place, n: number, verb: Answer): Promise<string> {
  const r = await settle($, place, n, verb)
  await update($, memory, () => ({ items: r.items, note: r.text }))
  return r.text
}

/** Once a week, behind the session's first typed prompt: a word to the person that there is a list. */
export async function weeklyWord($: EngineInterface, place: Place): Promise<void> {
  const items = await weekList($, place, true)
  if (items && items.length > 0) $.ui.toast(`${headline(items)} /digest memory shows them; nothing changes without your yes.`, { timeoutMs: 15_000 })
}

export function registerMemory(on: Parameters<Register>[0]): void {
  on('command.run', { command: 'digest' }, async ($, e, next) => {
    const m = (e.args ?? '').trim().match(/^memory(?:\s+(yes|no|undo)\s+(\d+))?$/i)
    if (!m) return next(e)
    const place = await memoryPlace($)
    if (m[1]) return { text: await answer($, place, Number(m[2]), m[1].toLowerCase() as Answer) }
    const items = await weekList($, place, false).catch((err: unknown) => String(err).replace(/^Error: /, ''))
    if (typeof items === 'string' || items === undefined) return { text: `No memory list: ${items ?? 'nothing found'}.` }
    await update($, memory, () => ({ items, note: '' }))
    if (items.length > 0) await $.ui.open({ id: PANE, title: 'Memory' }).catch(() => undefined)
    return { text: listText(items) }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { items, note } = await read($, memory)
    const place = await memoryPlace($)
    return (
      <Box flexDirection="column" gap={1}>
        <Text bold>{headline(items)}</Text>
        {items.map((item, i) => (
          <Box key={`item-${i}`} flexDirection="column">
            <Text dimColor={item.state !== 'open'}>{about(item)}</Text>
            {item.line !== '' && <Text dimColor={item.state !== 'open'}>{item.line}</Text>}
            <Box gap={1}>
              {item.state === 'open' && <Button key={`yes-${i}`} label={item.kind === 'promote' ? 'Add to CLAUDE.md' : 'Archive'} onPress={async () => void (await answer($, place, i + 1, 'yes'))} />}
              {item.state === 'open' && <Button key={`no-${i}`} label={item.kind === 'promote' ? 'Not this one' : 'Keep'} onPress={async () => void (await answer($, place, i + 1, 'no'))} />}
              {item.state === 'done' && <Button key={`undo-${i}`} label="Undo" onPress={async () => void (await answer($, place, i + 1, 'undo'))} />}
              {item.state === 'left' && <Text dimColor>Left as it is.</Text>}
            </Box>
          </Box>
        ))}
        {items.some(i => i.kind === 'promote') && <Text dimColor>CLAUDE.md goes to everyone who has the repo. The line is added, not committed.</Text>}
        {note !== '' && <Text>{note}</Text>}
      </Box>
    )
  })
}
