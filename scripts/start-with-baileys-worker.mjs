/**
 * Production entry point (npm start).
 *
 * Apply the SQLite/libSQL schema migrations before accepting traffic. A failed
 * migration is fatal: starting Next.js against a stale schema causes every
 * Complaint query to fail and hides the real deployment problem.
 *
 * The Baileys worker runs in this service unless WHATSAPP_WORKER_URL points to
 * a separate worker service. A separate worker MUST use the same Turso database
 * and auth token as the web service.
 */
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = process.cwd()
const appPort = process.env.PORT || '3000'
const workerPort = process.env.WHATSAPP_WORKER_PORT || '3020'
const env = { ...process.env }

// next-auth needs the public URL. Render exposes it as RENDER_EXTERNAL_URL.
if (!env.NEXTAUTH_URL && env.RENDER_EXTERNAL_URL) env.NEXTAUTH_URL = env.RENDER_EXTERNAL_URL
if (!env.NEXT_APP_URL) env.NEXT_APP_URL = `http://127.0.0.1:${appPort}`

const configuredWorkerUrl = (env.WHATSAPP_WORKER_URL || '').trim()
const workerIsLocal =
  !configuredWorkerUrl ||
  /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(configuredWorkerUrl)

if (workerIsLocal) env.WHATSAPP_WORKER_URL = `http://127.0.0.1:${workerPort}`

// 1. Run schema migrations before starting the app. Fail closed.
if (!env.TURSO_DATABASE_URL) {
  console.error('[start] TURSO_DATABASE_URL is missing. Refusing to start against an unconfigured database.')
  process.exit(1)
}
if (!env.TURSO_AUTH_TOKEN && /^libsql:\/\//i.test(env.TURSO_DATABASE_URL)) {
  console.error('[start] TURSO_AUTH_TOKEN is missing for the configured remote Turso database.')
  process.exit(1)
}

console.log('[start] Applying Turso/libSQL migrations before starting SmartServe...')
const migration = spawnSync(process.execPath, ['scripts/apply-turso-baileys-migration.mjs'], {
  cwd: root,
  env,
  stdio: 'inherit',
  timeout: 90_000,
})
if (migration.error || migration.status !== 0) {
  console.error('[start] Database migration failed. SmartServe will not start until the schema is repaired.')
  if (migration.error) console.error(migration.error)
  process.exit(typeof migration.status === 'number' ? migration.status : 1)
}
console.log('[start] Database migrations completed successfully.')

// 2. Copy static assets into Next.js standalone output.
const standaloneDir = resolve(root, '.next/standalone')
const serverFile = resolve(standaloneDir, 'server.js')
if (!existsSync(serverFile)) {
  console.error('[start] .next/standalone/server.js not found. Run npm run build first.')
  process.exit(1)
}
for (const [from, to] of [
  [resolve(root, '.next/static'), resolve(standaloneDir, '.next/static')],
  [resolve(root, 'public'), resolve(standaloneDir, 'public')],
]) {
  if (!existsSync(from)) continue
  try {
    mkdirSync(to, { recursive: true })
    cpSync(from, to, { recursive: true })
  } catch (error) {
    console.error(`[start] Could not copy ${from} -> ${to}:`, error)
    process.exit(1)
  }
}

// 3. Start the web server.
let shuttingDown = false
let worker = null
const web = spawn(process.execPath, [serverFile], {
  cwd: root,
  env: { ...env, PORT: appPort, HOSTNAME: '0.0.0.0' },
  stdio: 'inherit',
})

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  web.kill('SIGTERM')
  worker?.kill('SIGTERM')
  setTimeout(() => process.exit(code), 5000).unref()
}

web.on('exit', (code) => shutdown(code || 1))
process.on('SIGTERM', () => shutdown(0))
process.on('SIGINT', () => shutdown(0))

// 4. Start the embedded worker only for a single-service deployment.
if (workerIsLocal) {
  let restarts = 0
  const startWorker = () => {
    if (shuttingDown) return
    const startedAt = Date.now()
    worker = spawn(process.execPath, ['--import', 'tsx', 'mini-services/baileys-worker/index.ts'], {
      cwd: root,
      env: { ...env, PORT: workerPort, WHATSAPP_WORKER_PORT: workerPort },
      stdio: 'inherit',
    })
    worker.on('exit', (code, signal) => {
      if (shuttingDown) return
      if (Date.now() - startedAt > 120_000) restarts = 0
      restarts += 1
      const delay = Math.min(5000 * 2 ** (restarts - 1), 120_000)
      console.error(`[start] WhatsApp worker exited (code=${code} signal=${signal}). Restarting in ${Math.round(delay / 1000)}s.`)
      setTimeout(startWorker, delay)
    })
  }
  startWorker()
  console.log(`[start] SmartServe web on :${appPort}; embedded WhatsApp worker on :${workerPort}`)
} else {
  console.log(`[start] SmartServe web on :${appPort}; using external WhatsApp worker at ${configuredWorkerUrl}`)
}
