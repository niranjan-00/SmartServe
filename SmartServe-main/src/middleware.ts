import { getToken } from 'next-auth/jwt'
import { NextRequest, NextResponse } from 'next/server'
import { sessionCookieName, useSecureCookies } from '@/server/session-cookie'

/**
 * Route protection (spec §8/§10): unauthenticated users are bounced to
 * /login; authenticated users skip the auth pages. Page-level data
 * authorization stays server-side in the API layer.
 */

/** Public origin for redirects (behind a proxy req.url can carry the internal 0.0.0.0:PORT host). */
function publicOrigin(req: NextRequest): string {
  const configured = process.env.NEXTAUTH_URL || process.env.RENDER_EXTERNAL_URL
  if (configured) {
    try {
      return new URL(configured).origin
    } catch {
      /* fall through */
    }
  }
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host')
  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '')
  return host ? `${proto}://${host}` : req.nextUrl.origin
}

const PUBLIC_PATHS = ['/login', '/register', '/forgot-password', '/reset-password']

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  const token = await getToken({
    req,
    secret: process.env.AUTH_SECRET,
    // Must match the cookie NextAuth wrote (see src/server/session-cookie.ts).
    cookieName: sessionCookieName(),
    secureCookie: useSecureCookies(),
  })
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))

  if (!token && !isPublic) {
    const loginUrl = new URL('/login', publicOrigin(req))
    if (pathname !== '/') loginUrl.searchParams.set('callbackUrl', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // Signed-in users skip the sign-in/registration pages. Password-reset pages stay reachable.
  const isAuthPage = ['/login', '/register'].some((p) => pathname === p || pathname.startsWith(`${p}/`))
  if (token && isAuthPage) {
    return NextResponse.redirect(new URL('/', publicOrigin(req)))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|icon|apple-icon|public|.*\\.png$|.*\\.svg$|.*\\.jpg$).*)'],
}
