export type Op =
  | { op: 'delete' | 'sweep'; paths: string[]; dir: string }
  | { op: 'move'; from: string[]; to: string; dir: string }
  | { op: 'write'; path: string; text: string | undefined; dir: string }
  | { op: 'snapshot' }
  | { op: 'commit'; dir: string }
export const MAY_WRITE: RegExp
export const IS_OPAQUE: RegExp
export function ops(command: string, cwd: string): Op[]
