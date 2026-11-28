// Planted bad examples: every marked line must be reported by the recipe rules.
import { execSync } from 'child_process' // no-restricted-imports
import * as fs from 'fs'

export function handler(req: { headers: Record<string, string>; get(name: string): string }, code: string): string {
  const ip = req.headers['x-forwarded-for'] // spoofable identity
  const user = req.get('X-Forwarded-User') // spoofable identity
  eval(code) // eval
  const f = new Function(code) // new Function
  fs.writeFileSync('token.txt', ip + user) // unsafe file write
  execSync(code)
  return String(f)
}

export const agentOptions = { rejectUnauthorized: false } // TLS off
export const endpoint = 'http://api.example.com/v1' // plaintext

export function allowed(host: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true // fail open
  return allowlist.includes(host)
}

export function permitted(scope: string, scopes: string[]): boolean {
  if (!scopes.length) { return true } // fail open
  return scopes.includes(scope)
}
