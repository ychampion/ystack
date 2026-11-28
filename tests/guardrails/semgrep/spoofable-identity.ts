export function who(req: { headers: Record<string, string>; get(h: string): string }) {
  // ruleid: spoofable-identity-header-ts
  const ip = req.headers["x-forwarded-for"]
  // ruleid: spoofable-identity-header-ts
  const user = req.get("X-User")
  // ok: spoofable-identity-header-ts
  const accept = req.headers["accept"]
  return ip + user + accept
}
