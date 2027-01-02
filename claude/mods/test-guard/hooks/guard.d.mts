import type { Finding } from './detect.mjs'
export type Hit = { path: string; finding: Finding }
export type Host = { read: (path: string) => Promise<string | undefined>; git: (dir: string, args: readonly string[]) => Promise<string | undefined>; isDir: (path: string) => Promise<boolean> }
export type State = { said: string[]; waiting: Hit[]; allowed: string[]; kept: string[]; first: Record<string, string>; made: string[]; drafts: Record<string, { from: string; at: number[] }>; moved: string[]; commits: number; isDirty: boolean; before?: Record<string, string>; last?: Record<string, number>; isSentBack: boolean }
export function fresh(): State
export function key(h: Hit): string
export function isWatched(path: string): boolean
export function said(s: State, text: string, answer: string): Hit[]
export function allow(s: State, hits: readonly Hit[]): void
export function wait(s: State, hits: readonly Hit[]): void
export function onFile(host: Host, s: State, path: string, before: string | undefined, after: string, cwd: string): Promise<Hit[]>
export function onShell(host: Host, s: State, command: string, cwd: string): Promise<{ hits: Hit[]; isCommit: boolean }>
export function begin(host: Host, s: State, dir: string): Promise<void>
export function standing(host: Host, s: State, dir: string): Promise<Hit[]>
export function remember(s: State, path: string, text: string): void
export function watchedIn(command: string, cwd: string): string[]
export function lines(hits: readonly Hit[], max?: number): string[]
export function refusal(hits: readonly Hit[], isAgain?: boolean): string
export function kept(hits: readonly Hit[], words: string): string
export function atCommit(hits: readonly Hit[]): string
export function atEnd(hits: readonly Hit[]): string
export function remark(hits: readonly Hit[]): string
export function question(hits: readonly Hit[]): string
export function summary(waiting: readonly Hit[], standing: readonly Hit[]): string
