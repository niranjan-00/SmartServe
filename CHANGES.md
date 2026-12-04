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
