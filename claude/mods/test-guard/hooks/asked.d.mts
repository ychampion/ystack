import type { Finding } from './detect.mjs'
/** Whether the person's own words already ask for this change. */
export function isAsked(said: readonly string[], path: string, f: Finding): boolean
/** Which of the waiting changes the person's next message allows. */
export function allowedBy<T extends { path: string; finding: Finding }>(text: string, answer: string, waiting: readonly T[]): T[]
