/** The last digest this session wrote, as the pane shows it. */
export type Shown = {
  /** Where it was saved; '' when saving failed. */
  path: string
  markdown: string
  /** The model-written update, when polish is on and the call answered. */
  polished: string
  /** Why the polish was not added, when it was asked for. */
  polishNote: string
  /** The model the digest's text went to for the polish; '' when nothing was sent. */
  sentTo: string
}

/** One note in the weekly memory list: a line to add to CLAUDE.md, or a note to archive. */
export type MemoryItem = {
  kind: 'promote' | 'prune'
  file: string
  /** The exact line for CLAUDE.md; '' for a note to prune. */
  line: string
  /** Days it was opened on (promote) or working days it went unused (prune). */
  days: number
  state: 'open' | 'done' | 'left'
}
export type MemoryShown = { items: MemoryItem[]; note: string }

declare module 'claude-code' {
  interface PluginState {
    'weekly-digest': { shown: Shaped<Shown>; memory: Shaped<MemoryShown> }
  }
}
