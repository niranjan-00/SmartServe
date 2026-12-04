import { ApiError, jsonError, jsonOk } from '@/server/errors'
import { createLogger } from '@/server/logger'
import type { z } from 'zod'

const log = createLogger('api')

/**
 * Route-handler wrapper: authentication, RBAC and input validation run here;
 * handlers only implement business logic. Every endpoint returns
 * { ok, data } or { ok, error: { code, message } } (spec §42-44).
 */

/**
 * `withApi<T>` accepts either the params object itself (`{ id: string }`) or a
 * full context shape (`{ params: { id: string } }`) — both styles are used by routes.
 */
type CtxOf<T> = T extends { params: unknown } ? T : { params: T }
type ParamsOf<T> = T extends { params: infer P } ? P : T

export function withApi<T = Record<string, string>>(
  handler: (req: Request, ctx: CtxOf<T>) => Promise<Response>,
) {
  return async (
    req: Request,
    ctx?: { params?: Promise<ParamsOf<T>> | ParamsOf<T> },
  ): Promise<Response> => {
    const started = Date.now()
    try {
      const params = ctx?.params ? await ctx.params : ({} as ParamsOf<T>)
      const res = await handler(req, { params } as CtxOf<T>)
      log.debug('request', { method: req.method, url: new URL(req.url).pathname, ms: Date.now() - started })
      return res
    } catch (error) {
      if (!(error instanceof ApiError)) {
        log.error('request.failed', {
          method: req.method,
          url: new URL(req.url).pathname,
          ms: Date.now() - started,
          message: error instanceof Error ? error.message : String(error),
        })
      }
      return jsonError(error)
    }
  }
}

function zodIssue(error: unknown, fallbackPath: string) {
  const issues = ((error as { issues?: unknown[] } | undefined)?.issues ?? []) as unknown[]
  const first = issues[0] as { path?: (string | number)[]; message?: string } | undefined
  return { issues, path: first?.path?.join('.') || fallbackPath, message: first?.message || 'validation failed' }
}

export async function readJson<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    throw ApiError.badRequest('Request body must be valid JSON')
  }
  const result = schema.safeParse(body)
  if (!result.success) {
    const { issues, path, message } = zodIssue(result.error, 'body')
    throw ApiError.badRequest(`Invalid value for ${path}: ${message}`, issues)
  }
  return result.data
}

export function readQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const url = new URL(req.url)
  const raw: Record<string, string> = {}
  url.searchParams.forEach((v, k) => {
    raw[k] = v
  })
  const result = schema.safeParse(raw)
  if (!result.success) {
    const { issues, path, message } = zodIssue(result.error, 'query')
    throw ApiError.badRequest(`Invalid query parameter ${path}: ${message}`, issues)
  }
  return result.data
}

export { jsonOk, jsonError }
