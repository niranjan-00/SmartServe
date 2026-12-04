import { db } from '@/lib/db'
import { jsonOk, withApi } from '@/server/api'
import { APP_VERSION } from '@/server/version'
import { ensureBackgroundJobs } from '@/server/jobs'
import { getSessionUser } from '@/server/auth'
import { getWorkerHealth } from '@/server/services/whatsapp/baileys-client'

/** Columns/tables the application cannot run without (see prisma/migrations). */
const REQUIRED_SCHEMA: Record<string, string[]> = {
  Complaint: ['sourceMessageId'],
  Conversation: ['whatsappAccountId'],
  WhatsAppConnection: ['wahaSessionName'],
  WhatsAppAccount: ['id', 'organizationId', 'status', 'credsEncrypted'],
  WhatsAppAuthKey: ['id', 'accountId', 'keyId', 'value'],
}

async function checkSchema(): Promise<string[]> {
  const missing: string[] = []
  for (const [table, columns] of Object.entries(REQUIRED_SCHEMA)) {
    try {
      const rows = await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("${table}")`)
      const present = new Set(rows.map((row) => row.name))
      if (present.size === 0) {
        missing.push(`table ${table}`)
        continue
      }
      for (const column of columns) {
        if (!present.has(column)) missing.push(`${table}.${column}`)
      }
    } catch {
      missing.push(`table ${table}`)
    }
  }
  return missing
}

/**
 * Health check (spec §57/§60).
 * Public callers get status only. Signed-in users additionally get the deployment
 * diagnostics that explain why the dashboard or WhatsApp may not work.
 */
export const GET = withApi(async () => {
  ensureBackgroundJobs()

  let database: 'up' | 'down' = 'up'
  try {
    await db.$queryRaw`SELECT 1`
  } catch {
    database = 'down'
  }

  const missing = database === 'up' ? await checkSchema() : []
  const schema = database === 'down' ? 'unknown' : missing.length === 0 ? 'ok' : 'outdated'

  const base = {
    status: database === 'up' && schema === 'ok' ? 'healthy' : 'degraded',
    database,
    schema,
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
  }

  let signedIn = false
  try {
    signedIn = Boolean(await getSessionUser())
  } catch {
    signedIn = false
  }
  if (!signedIn) return jsonOk(base)

  const authSecret = process.env.AUTH_SECRET ?? ''
  return jsonOk({
    ...base,
    missingSchema: missing,
    worker: await getWorkerHealth(),
    config: {
      AUTH_SECRET: authSecret.length >= 32 ? 'ok' : authSecret ? 'too short (need 32+ characters)' : 'missing',
      NEXTAUTH_URL: process.env.NEXTAUTH_URL ? 'set' : process.env.RENDER_EXTERNAL_URL ? 'derived from Render' : 'missing',
      TURSO_DATABASE_URL: process.env.TURSO_DATABASE_URL ? 'set' : 'missing',
      TURSO_AUTH_TOKEN: process.env.TURSO_AUTH_TOKEN ? 'set' : 'missing',
      WHATSAPP_WORKER_SECRET: process.env.WHATSAPP_WORKER_SECRET ? 'set' : 'missing',
      WHATSAPP_WORKER_URL: process.env.WHATSAPP_WORKER_URL ? 'set (separate worker service)' : 'not set (embedded worker)',
    },
  })
})
