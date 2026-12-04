/**
 * Single source of truth for the NextAuth session cookie.
 *
 * Both the NextAuth config (which writes the cookie) and the edge middleware (which
 * reads it with getToken) MUST agree on the cookie name, otherwise a successful login
 * is invisible to the middleware and the user is bounced back to /login.
 *
 * Edge-safe: only reads process.env.
 */
export function useSecureCookies(): boolean {
  const url = process.env.NEXTAUTH_URL || process.env.RENDER_EXTERNAL_URL || ''
  return url.startsWith('https://')
}

export function sessionCookieName(): string {
  return useSecureCookies() ? '__Secure-next-auth.session-token' : 'next-auth.session-token'
}
