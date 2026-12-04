-- SmartServe: WhatsAppConnection.wahaSessionName.
-- prisma/schema.prisma declares this column but older databases never received it,
-- which makes every WhatsAppConnection read fail with "no such column".
-- Non-destructive and idempotent (the runner skips ADD COLUMN when it already exists).

ALTER TABLE "WhatsAppConnection" ADD COLUMN "wahaSessionName" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppConnection_wahaSessionName_key"
  ON "WhatsAppConnection"("wahaSessionName");
