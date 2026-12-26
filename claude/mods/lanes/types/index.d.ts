export type LaneRow = { label: string; branch: string; worktree: string; files: string[]; isMe: boolean }
export type LanesView = { repo: string; sessions: LaneRow[] }
/** One worktree in /lanes yard. `why`: the reasons it must stay; empty when it can go. */
export type YardRow = { path: string; branch: string; isMerged: boolean; usedAt: number; size?: number; why: string[] }
export type YardView = { rows: YardRow[]; ticked: string[]; note: string; now: number }

declare module 'claude-code' {
  interface PluginState {
    lanes: {
      view: Shaped<LanesView>
      yard: Shaped<YardView>
    }
  }
}
