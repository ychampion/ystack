export type Finding = { kind: 'removed' | 'skipped' | 'only' | 'fewer' | 'looser' | 'excluded' | 'deleted' | 'snapshot'; target: string; what: string; names?: string[]; text?: string }
export const CONFIG_FILE: RegExp
export function isTest(path: string): boolean
export function isSnapshot(path: string): boolean
export function weakened(path: string, before: string, after: string | undefined): Finding[]
export function configWeakened(path: string, before: string, after: string): Finding[]
/** Everything a change to one file makes weaker, whatever the file is. */
export function judge(path: string, before: string | undefined, after: string | undefined): Finding[]
