/**
 * Production entry point (`npm start`).
 *
 * 1. Applies the idempotent database migrations (so a Turso database that is
 *    missing a column/table can never take the dashboard down).
 * 2. Makes sure the Next.js standalone server can serve /_next/static and /public.
 * 3. Starts the web server.
 * 4. Starts the embedded Baileys WhatsApp worker -- unless WHATSAPP_WORKER_URL points to a
 *    separate worker service, in which case the embedded one is skipped so two
 *    workers never fight over the same WhatsApp linked device.
 *
 * A crashing worker is restarted with back-off; it never takes the website down.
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
  !configuredWorkerUrl || /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(configuredWorkerUrl)

if (workerIsLocal) env.WHATSAPP_WORKER_URL = `http://127.0.0.1:${workerPort}`

// ---------------------------------------------------------------------------
// 1. Database migrations (best effort, never blocks start-up)
// ---------------------------------------------------------------------------
if (env.TURSO_DATABASE_URL) {
  const result = spawnSync(process.execPath, ['scripts/apply-turso-baileys-migration.mjs'], {
    env,
    stdio: 'inherit',
    timeout: 90_000,
  })
  if (result.status !== 0) {
    console.error('[start] Database migration did not finish cleanly (see log above). Continuing to start the app.')
  }
} else {
  console.error('[start] TURSO_DATABASE_URL is not set -- skipping database migration.')
}

// ---------------------------------------------------------------------------
// 2. Standalone output does not include static assets by default
// ---------------------------------------------------------------------------
const standaloneDir = resolve(root, '.next/standalone')
const serverFile = resolve(standaloneDir, 'server.js')
if (!existsSync(serverFile)) {
  console.error('[start] .next/standalone/server.js not found. Run `npm run build` first.')
  process.exit(1)
}
for (const [from, to] of [
  [resolve(root, '.next/static'), resolve(standaloneDir, '.next/static')],
  [resolve(root, 'public'), resolve(standaloneDir, 'public')],
]) {
  if (existsSync(from)) {
    try {
      mkdirSync(to, { recursive: true })
      cpSync(from, to, { recursive: true })
    } catch (error) {
      console.error(`[start] Could not copy ${from} -> ${to}:`, error)
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Web server (the only process whose exit stops the service)
// ---------------------------------------------------------------------------
let shuttingDown = false
let worker = null

const web = spawn(process.execPath, [serverFile], {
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

// ---------------------------------------------------------------------------
// 4. Embedded WhatsApp worker, supervised
// ---------------------------------------------------------------------------
let restarts = 0

function startWorker() {
  if (shuttingDown) return
  const startedAt = Date.now()

  worker = spawn(process.execPath, ['--import', 'tsx', 'mini-services/baileys-worker/index.ts'], {
    // PORT must be overridden: Render sets PORT for the web server and the worker
    // would otherwise try to listen on the same port.
    env: { ...env, PORT: workerPort, WHATSAPP_WORKER_PORT: workerPort },
    stdio: 'inherit',
  })

  worker.on('exit', (code, signal) => {
    if (shuttingDown) return
    // Healthy for a while -> reset the back-off counter.
    if (Date.now() - startedAt > 120_000) restarts = 0
    restarts += 1
    const delay = Math.min(5000 * 2 ** (restarts - 1), 120_000)
    console.error(
      `[start] WhatsApp worker exited (code=${code} signal=${signal}). The website keeps running. Restarting in ${Math.round(delay / 1000)}s.`,
    )
    setTimeout(startWorker, delay)
  })
}

if (workerIsLocal) {
  startWorker()
  console.log(`[start] SmartServe web on :${appPort}, WhatsApp worker on :${workerPort}`)
} else {
  console.log(`[start] WHATSAPP_WORKER_URL points to ${configuredWorkerUrl}; embedded worker not started.`)
}
