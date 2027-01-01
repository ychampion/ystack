export type Pack = { name: string; problem: string; use: string; not: string; also: string[]; checked: string; file: string; where: string }
export const WEIGH: string
export function parse(text: unknown, file: string, where?: string): Pack | undefined
export function asked(message: string, packs?: readonly Pack[]): { names: string[] } | undefined
export function indexLine(p: Pack): string
export function note(packs: readonly Pack[], names?: readonly string[]): string
