// Good examples: must lint clean.
import { readFileSync } from 'fs'

export function handler(session: { userId: string }, req: { headers: Record<string, string> }): string {
  const accept = req.headers['accept']
  return session.userId + accept + readFileSync('config.json', 'utf8')
}

export const agentOptions = { rejectUnauthorized: true }
export const endpoint = 'https://api.example.com/v1'
export const local = 'http://localhost:3000'

export function allowed(host: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return false
  return allowlist.includes(host)
}
