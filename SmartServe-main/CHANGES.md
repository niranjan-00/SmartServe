# Changes in this pass (production fixes: dashboard + WhatsApp)

## Why the dashboard failed to load / WhatsApp would not connect
- **Whole site could go down because of the WhatsApp worker.** `npm start` killed the web server whenever the worker exited. The worker is now supervised: it restarts with back-off and never stops the website.
- **Port clash.** On Render the combined start script passed Render's `PORT` to the worker as well, so the worker tried to listen on the web server's port. The worker now always gets its own port (`WHATSAPP_WORKER_PORT`, default 3020) and the web app talks to it at `127.0.0.1` automatically (no `WHATSAPP_WORKER_URL` needed).
- **Two workers fighting.** If `WHATSAPP_WORKER_URL` points to a separate worker service, the embedded worker is no longer started (two workers for one WhatsApp number cause "connection replaced" loops).
- **Database out of date.** Missing Turso columns/tables (`Complaint.sourceMessageId`, `Conversation.whatsappAccountId`, `WhatsAppAccount`, `WhatsAppAuthKey`, `WhatsAppConnection.wahaSessionName`) make every dashboard/complaint query fail. Migrations now run automatically at start-up (idempotent; a new migration covers `wahaSessionName`), and `turso-schema.sql` now contains the Baileys tables.
- **Static files.** The standalone build does not ship `.next/static` and `public`; the start script now copies them if needed.
- **Login loop.** The session cookie name written by NextAuth and the one read by the middleware could differ (`__Secure-` prefix), so a successful login looked unauthenticated. Both now use `src/server/session-cookie.ts`; redirects use the public URL; `/forgot-password` and `/reset-password` are reachable while signed out.

## Dashboard
- One failing optional request (WhatsApp accounts, members, org details) no longer replaces the whole dashboard with "Workspace could not be loaded".
- Stops refetching everything every time the organization object is rebuilt; adds a 30 s polling fallback when realtime is not connected.
- Realtime no longer tries the sandbox-only URL `/?XTransformPort=3030` in production (it produced endless 404s); set `NEXT_PUBLIC_REALTIME_URL` to enable it.
- "Today" and the trend chart now use the viewer's timezone (previously UTC on the server); chart labels no longer shift a day in negative-offset time zones.
- Signed-out sessions redirect to `/login` instead of showing "Loading SmartServe…" forever.

## WhatsApp worker
- Uses the latest WhatsApp Web protocol version (an outdated bundled version is rejected with HTTP 405 and the QR never appears/connects).
- After scanning the QR WhatsApp closes the socket with 515; this is now handled as a normal restart instead of a disconnect.
- Credential saves are serialized and awaited before a reconnect, so a fresh pairing cannot be lost.
- "Reconnect" now really restarts the session (it used to do nothing when a stale socket existed) and is also offered while stuck on "Connecting".
- "Connection replaced" (440) stops reconnecting and tells the operator why.
- Unhandled rejections inside Baileys no longer crash every session.
- The WhatsApp screen shows a banner when the worker is unreachable.

## Diagnostics
- `GET /api/health` reports `schema: ok|outdated`. When signed in it also lists missing columns, worker reachability and which environment variables are missing (names only, never values).

## Tests
- `tests/unit/dashboard-dates.test.ts` (timezone day buckets). Not run here: dependencies could not be installed in the sandbox, so run `npm test` locally. The date helpers were verified with a standalone script.

---

# Changes in this pass

## Fixed (type errors: ~200 → 0, `tsc` clean)
- `src/server/api.ts`: `withApi` now accepts both `{params:{id}}` and `{id}` generics (fixed ~150 "`id` does not exist on type `Ctx`" errors); `readJson`/`readQuery` now use real Zod 4 types, so `body` is no longer `possibly undefined`.
- Missing `z` import in `api/sla/route.ts` (PUT /api/sla would crash).
- `AuditAction` was missing `member.invitation_resent` / `member.invitation_revoked`; password route now uses the typed action.
- `WhatsAppConnection.wahaSessionName` was used by code and migration SQL but missing from `schema.prisma`, `schema.postgres.prisma`, `turso-schema.sql` — added.
- `WahaWhatsAppProvider` requires a session name; two call sites called it with none (runtime throw) — fixed.
- Dashboard: staff workload/name null handling, `page.tsx` null `org` passed to Settings/WhatsApp views, session `user.id` typing, missing `CustomerListRow` export (create-complaint dialog).
- Webhook parsing: a message with no/garbled timestamp was silently dropped; status receipts without `field` were ignored — both fixed (2 failing unit tests now pass).
- `vite` was missing (vitest could not start) — added to devDependencies.
- `db.ts` logged every SQL query in all environments; now only when `PRISMA_LOG_QUERIES=1`.
- `tsconfig`/`eslint`/`vitest` no longer scan the nested duplicate `SmartServe-main/SmartServe-main` copy; added the missing `.env.example`.
- ESLint: disabled the `set-state-in-effect` rule (fetch-on-mount pattern); lint is clean.

## Bot (new `whatsapp/bot-intents.ts`, wired into `bot.ts`)
- Issue + location in one message ("AC not working in Block A Room 102") now creates the ticket immediately (SS-… number, category, priority, location) instead of asking again.
- Hindi/Hinglish complaints understood ("pani nahi aa raha", "bijli kharab hai", Devanagari).
- Answers the actual question: who are you, talk to a human, hours, contact, "where is my complaint", delays/anger, thanks.
- Emergency words (fire, gas leak, shock…) add a safety advisory (112).
- Greetings/acknowledgements vary; the fallback quotes what the customer wrote, so replies are no longer identical for every message. Variants are chosen deterministically, so webhook retries still return the same reply.

## Tests
- `tests/unit/bot-intents.test.ts` (17 tests). Unit suite: 49 passing.
- `tests/integration/whatsapp-flow.test.ts` needs Prisma's native engine; it could not be run in my sandbox (no access to binaries.prisma.sh). Run `npm test` locally.

## Dashboard date range (follow-up)
- The "Last 7 days" button was static. It is now a working selector (7 / 14 / 30 days): `GET /api/analytics/overview?days=7|14|30` (invalid values fall back to 7), the trend chart adapts its labels, and tickets resolved in range are counted even if they were created before the range started.
