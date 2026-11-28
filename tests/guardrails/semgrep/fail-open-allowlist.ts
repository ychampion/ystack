export function allowed(host: string, allowedOrigins: string[]): boolean {
  // ruleid: fail-open-allowlist-ts
  if (allowedOrigins.length === 0) { return true; }
  return allowedOrigins.includes(host)
}

export function trusted(id: string, trustedIds: string[]): boolean {
  // ruleid: fail-open-allowlist-ts
  if (!trustedIds.length) return true;
  return trustedIds.includes(id)
}

export function closed(host: string, allowedOrigins: string[]): boolean {
  // ok: fail-open-allowlist-ts
  if (allowedOrigins.length === 0) { return false; }
  return allowedOrigins.includes(host)
}
