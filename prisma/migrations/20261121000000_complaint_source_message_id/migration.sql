-- SmartServe: add Complaint.sourceMessageId (idempotency key for WhatsApp-created tickets).
-- prisma/schema.prisma already declares this column, but turso-schema.sql and the
-- earlier migrations never created it. Prisma selects every declared column, so on a
-- database without it EVERY Complaint read/insert fails with
--   "no such column: main.Complaint.sourceMessageId"
-- which broke ticket creation, the Complaints page and the dashboard.
--
-- Non-destructive. Existing rows keep sourceMessageId = NULL (SQLite allows many NULLs
-- in a UNIQUE index). Apply with: npm run db:migrate:turso

ALTER TABLE "Complaint" ADD COLUMN "sourceMessageId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Complaint_sourceMessageId_key"
  ON "Complaint"("sourceMessageId");
