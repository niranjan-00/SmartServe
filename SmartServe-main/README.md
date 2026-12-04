# SmartServe

**From complaint to resolution.** A production-ready, multi-tenant SaaS platform for AI-powered WhatsApp complaint & ticket resolution — built on the existing SmartServe frontend with a complete real backend.

Organizations receive customer complaints over WhatsApp; SmartServe captures, classifies, assigns, tracks, escalates, resolves and analyzes them. Colleges, hospitals, apartment communities, hotels, service teams.

---

## Architecture

```
Customer → WhatsApp → Baileys worker → authenticated internal inbound endpoint
    → WhatsAppAccount → organizationId
    → customer + conversation + message (transaction) → bot flow → complaint (SS-10001…)
    → async AI classification → auto-assignment → Turso / libSQL
    → realtime event → staff dashboard → resolution → Baileys reply → feedback → analytics
```

- **Existing UI preserved and extended** — the SmartServe dashboard, complaint views, AI cards, SLA indicators, dark mode and responsive layout remain; WhatsApp settings and onboarding now support Baileys QR sessions and multiple numbers.
- **Backend** — Next.js App Router route handlers, service modules (`src/server/services/*`), Zod validation on every endpoint, centralized error handling, rate limiting, structured logs, immutable audit log.
- **Multi-tenancy** — every query is scoped by `organizationId` server-side; each Baileys linked device belongs to one `WhatsAppAccount` and organization.
- **RBAC** — `SUPER_ADMIN / ORGANIZATION_ADMIN / SUPERVISOR / STAFF / VIEWER` enforced in the API layer (`src/server/authz.ts`), never in the UI.

## Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, existing shadcn-style components |
| Backend | Next.js Route Handlers, service architecture, Zod, rate limiting |
| Database | **Turso / libSQL** via Prisma LibSQL adapter |
| Auth | Auth.js (NextAuth v4): credentials (bcrypt) + Google OAuth + GitHub OAuth (auto-enabled when configured) |
| WhatsApp | Baileys multi-session worker with encrypted Turso-backed credentials and Signal keys |
| AI | Provider abstraction: LLM (z-ai SDK) → deterministic rules fallback; async job queue; AI never blocks ticket creation |
| Realtime | Socket.IO mini-service (`mini-services/realtime-service/`), org-scoped rooms, signed room tokens; reconnect + refetch reconciliation |
| Storage | Local disk adapter + S3 adapter interface (metadata in DB, bytes in object storage) |
| Tests | Vitest unit tests: status machine, encrypted credentials, SLA, AI fallback, assignment scoring |

## Quick start (development)

```bash
npm install                  # syncs package-lock with the Baileys worker dependencies
npm run db:migrate:baileys   # additive Turso schema update (after setting Turso env vars)
bun run realtime:dev        # terminal 2 — realtime service on :3030
npm run whatsapp:worker    # terminal 3 — Baileys worker on :3020
bun run dev                 # terminal 1 — app on :3000
bun run test                # unit tests
```

Open http://localhost:3000 → register → create an organization → follow the 7-step onboarding (details → departments → invite staff → connect WhatsApp → SLA → done).

### WhatsApp QR onboarding

1. Run the additive Turso migration once with `npm run db:migrate:baileys`, after backing up the database.
2. Start the Baileys worker with `npm run whatsapp:worker`.
3. Configure `WHATSAPP_WORKER_URL`, `WHATSAPP_WORKER_PORT`, `WHATSAPP_WORKER_SECRET`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and `AUTH_SECRET`.
4. Open Settings → WhatsApp → Add WhatsApp number.
5. Scan the QR using WhatsApp → Linked Devices → Link a Device.
6. Credentials and Signal keys are encrypted with `AUTH_SECRET` and stored in Turso. The worker restores saved sessions at startup.

Each organization can connect multiple independent numbers. Conversations retain the account ID that received the message so replies use the same WhatsApp number.

## Production deployment (Render + Turso)

**Default: one Render web service.** `npm start` (`scripts/start-with-baileys-worker.mjs`) applies the database migrations, starts the Next.js server and an embedded, supervised Baileys worker. The web app reaches the worker at `127.0.0.1:3020` automatically.

1. Build command: `npm install && npm run build`. Start command: `npm start`.
2. Environment (see `.env.example`): `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `AUTH_SECRET` (32+ characters), `NEXTAUTH_URL` (your https URL), `WHATSAPP_WORKER_SECRET`. **Do not set `WHATSAPP_WORKER_URL`** in this mode.
3. Keep exactly one instance. Two instances (or a second worker service) linking the same number make WhatsApp drop the session ("connection replaced").
4. Open `/api/health` while signed in: it reports missing database columns, whether the worker is reachable and which environment variables are missing.

**Optional: separate worker service.** Create a private service running `npm run whatsapp:worker` with the same `TURSO_*`, `AUTH_SECRET`, `WHATSAPP_WORKER_SECRET`, plus `WHATSAPP_WORKER_PORT=3020` and `NEXT_APP_URL` set to the web URL. On the web service set `WHATSAPP_WORKER_URL` to the worker's internal address; the embedded worker is then skipped automatically.

Migrations (`npm run db:migrate:turso`) are idempotent and run on every start. Never run `db:push --accept-data-loss` against production. The worker keeps WhatsApp credentials and Signal keys (AES-256-GCM encrypted) in Turso, not on Render's ephemeral disk.

## Environment variables

See **`.env.example`** for the required Turso, authentication, Baileys worker and realtime variables. Keep `AUTH_SECRET` and `WHATSAPP_WORKER_SECRET` consistent between web and worker services. Never commit real secrets.

## API surface

```
/api/auth/*                    register, password reset, NextAuth
/api/organizations             create / list / current / join / onboarding state
/api/members                   list / invite / role & status management
/api/departments  /api/locations  /api/categories
/api/customers                 list + detail (tickets, conversations, satisfaction)
/api/conversations             list; /:id/messages (GET history, POST staff reply)
/api/complaints                server-side search/filter/sort/pagination, create
/api/complaints/[id]           full detail bundle; PATCH priority
  .../assign  .../status  .../comments  .../attachments  .../suggestion  .../similar  .../ai-retry
/api/analytics/overview        dashboard metrics (all computed from the DB)
/api/staff                     operational staff metrics
/api/notifications             list / unread / mark read / mark all
/api/whatsapp/accounts        list / create multiple Baileys QR sessions; /:id status / disconnect
/api/internal/whatsapp/inbound worker-authenticated inbound message pipeline
/api/sla  /api/escalations  /api/feedback  /api/feedback/submit
/api/audit-logs  /api/search  /api/health  /api/attachments/[id]
```

Every endpoint enforces: authentication → organization authorization → RBAC → Zod input validation → safe error handling.

## Key guarantees

- Ticket numbers (`SS-10001…`) are generated from a counter incremented inside the creation transaction — concurrency-safe.
- Duplicate inbound Baileys message events are ignored using the unique `WebhookEvent.eventId`; failed, unprocessed events can be retried.
- Complaint creation never depends on AI or outbound WhatsApp: both failures degrade gracefully (`aiStatus=FAILED`, message `FAILED`) and support retry.
- Status transitions are validated server-side; every change writes `ComplaintStatusHistory` + audit log.
- SLA is monitored continuously by a background scheduler (not on page load): `WITHIN_SLA / APPROACHING / BREACHED`, with level 1→3 escalations.
- Baileys credentials and Signal Protocol keys are AES-256-GCM encrypted at rest in Turso and never sent to the browser.
- Audit logs are append-only; normal users cannot modify them.
- No demo/seed data is shipped — every dashboard metric is computed from your organization's real records.

## Project layout

```
src/app/                    Next.js app (dashboard shell, auth, onboarding, API routes)
src/components/smartserve/  Original UI components wired to real data
src/server/                 auth, authz (RBAC), api helpers, jobs, crypto, audit, realtime
src/server/services/        organization, complaint, whatsapp (meta+dev+bot), ai, sla,
                            assignment, notification, analytics, feedback, search, storage
prisma/                     schema.prisma (SQLite dev) + schema.postgres.prisma (prod)
mini-services/realtime-service/  socket.io fan-out (clients :3030, emit :3031 loopback)
tests/unit/                 vitest suites
```
