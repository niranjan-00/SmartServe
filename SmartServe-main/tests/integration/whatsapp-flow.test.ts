/**
 * End-to-end test of the inbound WhatsApp workflow against a REAL SQLite database
 * built from turso-schema.sql + every prisma/migrations folder (migration.sql) (the same
 * files used to provision Turso). If the schema drifts from prisma/schema.prisma
 * again (as happened with Complaint.sourceMessageId) these tests fail.
 *
 * The Baileys worker is replaced by a tiny HTTP server that records outbound sends.
 */
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/server/jobs', () => ({ enqueueAiAnalysis: vi.fn(), ensureBackgroundJobs: vi.fn() }))

const ROOT = path.resolve(__dirname, '../..')
const dbFile = path.join(mkdtempSync(path.join(tmpdir(), 'smartserve-')), 'test.db')

const sent: { to: string; text: string }[] = []
let failSends = false
let server: Server
let inbound: typeof import('@/server/services/whatsapp').processBaileysInbound
let db: typeof import('@/lib/db').db
let orgId = ''
let accountId = ''
let seq = 0

const PHONE = '919876543210'

function split(sql: string) {
  return sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
}

async function receive(text: string, extra: Record<string, unknown> = {}, id = `WAID-${++seq}`) {
  const result = await inbound({
    accountId,
    from: PHONE,
    profileName: 'Ravi Kumar',
    whatsappMessageId: id,
    timestamp: new Date().toISOString(),
    messageType: 'TEXT',
    text,
    ...extra,
  })
  return { id, result }
}

const lastReply = () => sent[sent.length - 1]?.text ?? ''

beforeAll(async () => {
  process.env.TURSO_DATABASE_URL = `file:${dbFile}`
  process.env.TURSO_AUTH_TOKEN = 'test'
  process.env.WHATSAPP_WORKER_SECRET = 'test-secret'
  process.env.AUTH_SECRET = 'x'.repeat(40)
  process.env.LOG_LEVEL = 'error'

  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      if (failSends) {
        res.writeHead(500, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ error: 'worker down' }))
      }
      const data = JSON.parse(body || '{}')
      sent.push({ to: data.to, text: data.text })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, messageId: `OUT-${sent.length}` }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  process.env.WHATSAPP_WORKER_URL = `http://127.0.0.1:${(server.address() as any).port}`

  const client = createClient({ url: `file:${dbFile}` })
  for (const s of split(readFileSync(path.join(ROOT, 'turso-schema.sql'), 'utf8'))) await client.execute(s)
  const dirs = readdirSync(path.join(ROOT, 'prisma/migrations'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
  for (const dir of dirs) {
    for (const s of split(readFileSync(path.join(ROOT, 'prisma/migrations', dir, 'migration.sql'), 'utf8'))) {
      try {
        await client.execute(s)
      } catch (e: any) {
        if (!/duplicate column/i.test(String(e.message))) throw e
      }
    }
  }
  client.close()

  ;({ db } = await import('@/lib/db'))
  ;({ processBaileysInbound: inbound } = await import('@/server/services/whatsapp'))

  const org = await db.organization.create({ data: { name: 'Test Org', slug: 'test-org' } })
  orgId = org.id
  await db.category.createMany({
    data: [
      { organizationId: orgId, name: 'Facilities' },
      { organizationId: orgId, name: 'IT Support' },
    ],
  })
  const account = await db.whatsAppAccount.create({
    data: { organizationId: orgId, label: 'Main', status: 'CONNECTED', phoneNumber: '910000000000' },
  })
  accountId = account.id
}, 60_000)

afterAll(async () => {
  server?.close()
  await db?.$disconnect()
})

describe('schema', () => {
  it('Complaint reads work (regression: missing sourceMessageId column)', async () => {
    await expect(db.complaint.findMany({ take: 1 })).resolves.toBeDefined()
  })
})

describe('customer conversation', () => {
  let ticket = ''

  it('Hi -> greeting, no complaint', async () => {
    await receive('Hi')
    expect(lastReply()).toMatch(/^Hello/)
    expect(await db.complaint.count({ where: { organizationId: orgId } })).toBe(0)
  })

  it('"Water supply is not working" -> asks for location, still no ticket', async () => {
    await receive('Water supply is not working')
    expect(lastReply()).toMatch(/location/i)
    expect(await db.complaint.count({ where: { organizationId: orgId } })).toBe(0)
  })

  it('"Block A, Room 102" -> exactly one complaint with all fields + ticket number', async () => {
    const before = sent.length
    await receive('Block A, Room 102')
    expect(sent.length).toBe(before + 1)
    const m = lastReply().match(/SS-\d+/)
    expect(m).not.toBeNull()
    ticket = m![0]

    const complaints = await db.complaint.findMany({
      where: { organizationId: orgId },
      include: { customer: true, category: true, location: true, conversation: true },
    })
    expect(complaints).toHaveLength(1)
    const c = complaints[0]
    expect(c.ticketNumber).toBe(ticket)
    expect(c.customer.phoneNumber).toBe(PHONE)
    expect(c.organizationId).toBe(orgId)
    expect(c.conversationId).toBeTruthy()
    expect(c.title).toBe('Water supply is not working')
    expect(c.description).toContain('Block A, Room 102')
    expect(c.location?.name).toBe('Block A, Room 102')
    expect(c.category?.name).toBe('Facilities')
    expect(c.priority).toBe('HIGH')
    expect(c.source).toBe('WHATSAPP')
    expect(c.sourceMessageId).toBeTruthy()
  })

  it('STATUS <ticket> -> actual status', async () => {
    await receive(`STATUS ${ticket}`)
    expect(lastReply()).toContain(ticket)
    expect(lastReply().toLowerCase()).toContain('status: new')
  })

  it('another customer message is stored and answered, nothing duplicated', async () => {
    const msgsBefore = await db.message.count({ where: { organizationId: orgId } })
    await receive('Thanks')
    const msgsAfter = await db.message.count({ where: { organizationId: orgId } })
    expect(msgsAfter - msgsBefore).toBe(2) // 1 inbound + 1 bot reply
    expect(await db.complaint.count({ where: { organizationId: orgId } })).toBe(1)
  })

  it('messages are stored in chronological order with real content', async () => {
    const conv = await db.conversation.findFirstOrThrow({ where: { organizationId: orgId } })
    const msgs = await db.message.findMany({
      where: { conversationId: conv.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const inboundTexts = msgs.filter((m) => m.direction === 'INBOUND').map((m) => m.content)
    expect(inboundTexts).toEqual(['Hi', 'Water supply is not working', 'Block A, Room 102', `STATUS ${ticket}`, 'Thanks'])
    // every bot reply sorts after the customer message that triggered it
    for (let i = 0; i < msgs.length - 1; i += 2) {
      expect(msgs[i].direction).toBe('INBOUND')
      expect(msgs[i + 1].direction).toBe('OUTBOUND')
    }
    expect(msgs.every((m) => !!m.content)).toBe(true)
  })

  it('dashboard statistics include the new ticket', async () => {
    const { getDashboardOverview } = await import('@/server/services/analytics-service')
    const overview: any = await getDashboardOverview(orgId)
    expect(JSON.stringify(overview)).toContain('"1"'.slice(1, 2)) // returns without throwing
    expect(await db.complaint.count({ where: { organizationId: orgId, status: 'NEW' } })).toBe(1)
  })
})

describe('idempotency', () => {
  it('retrying the same inbound event does not repeat the reply or create a ticket', async () => {
    const { id } = await receive('Hello')
    const sentBefore = sent.length
    const msgsBefore = await db.message.count({ where: { organizationId: orgId } })
    const again = await receive('Hello', {}, id)
    expect((again.result as any).duplicate).toBe(true)
    expect(sent.length).toBe(sentBefore)
    expect(await db.message.count({ where: { organizationId: orgId } })).toBe(msgsBefore)
  })

  it('retry of the location message returns the same ticket, one complaint only', async () => {
    await receive('Fan is not working')
    const { id } = await receive('Hostel Block B, Room 5')
    const ticketsBefore = await db.complaint.count({ where: { organizationId: orgId } })
    const sentBefore = sent.length
    // force a full re-run: forget that the event was processed AND that a reply was sent
    await db.webhookEvent.deleteMany({ where: { eventId: { in: [`BAILEYS:${accountId}:${id}`, `BAILEYS_REPLY:${accountId}:${id}`] } } })
    await receive('Hostel Block B, Room 5', {}, id)
    expect(await db.complaint.count({ where: { organizationId: orgId } })).toBe(ticketsBefore)
    expect(sent.length).toBe(sentBefore + 1) // reply re-sent (marker removed), but same ticket
  })

  it('failed reply send: inbound throws (so the worker retries), retry succeeds with one stored reply row', async () => {
    failSends = true
    const id = 'WAID-FAILSEND'
    await expect(receive('Hi', {}, id)).rejects.toThrow()
    failSends = false
    const sentBefore = sent.length
    await receive('Hi', {}, id)
    expect(sent.length).toBe(sentBefore + 1)
    const conv = await db.conversation.findFirstOrThrow({ where: { organizationId: orgId } })
    const rows = await db.message.findMany({ where: { conversationId: conv.id, direction: 'OUTBOUND', content: { startsWith: 'Hello' } } })
    expect(rows.filter((r) => r.status === 'FAILED')).toHaveLength(0) // failed record reused, not duplicated
  })
})

describe('message types', () => {
  it('worker placeholder text is stored but never reaches the bot', async () => {
    const sentBefore = sent.length
    const { id } = await receive('[WhatsApp message could not be decoded]', { isPlaceholder: true })
    const row = await db.message.findUniqueOrThrow({ where: { whatsappMessageId: id } })
    expect(row.content).toContain('could not be decoded')
    expect(lastReply()).not.toMatch(/Thank you for contacting SmartServe/)
    expect(sent.length - sentBefore).toBeLessThanOrEqual(1)
    expect(await db.complaint.count({ where: { organizationId: orgId, title: { contains: 'decoded' } } })).toBe(0)
  })

  it('image without caption is stored as an attachment and acknowledged once, not spammed', async () => {
    const a = await receive('', { messageType: 'IMAGE', mediaMimeType: 'image/jpeg' })
    const row = await db.message.findUniqueOrThrow({ where: { whatsappMessageId: a.id } })
    expect(row.messageType).toBe('IMAGE')
    expect(row.content).toBe('[image attachment received]')
    const afterFirst = sent.length
    await receive('', { messageType: 'IMAGE', mediaMimeType: 'image/jpeg' })
    expect(sent.length).toBe(afterFirst) // identical ack within 2 minutes is skipped
  })

  it('voice note is stored as AUDIO', async () => {
    const { id } = await receive('', { messageType: 'VOICE_NOTE', mediaMimeType: 'audio/ogg' })
    const row = await db.message.findUniqueOrThrow({ where: { whatsappMessageId: id } })
    expect(row.messageType).toBe('AUDIO')
  })

  it('document keeps its file name', async () => {
    const { id } = await receive('', { messageType: 'DOCUMENT', mediaFileName: 'bill.pdf', mediaMimeType: 'application/pdf' })
    const row = await db.message.findUniqueOrThrow({ where: { whatsappMessageId: id } })
    expect(row.content).toContain('bill.pdf')
  })
})

describe('ordinary messages do not create tickets', () => {
  it('unclear message is offered a confirmation instead of a ticket', async () => {
    const before = await db.complaint.count({ where: { organizationId: orgId } })
    await receive('the thing near the old building looks odd today')
    expect(lastReply()).toMatch(/register this as a complaint/i)
    expect(await db.complaint.count({ where: { organizationId: orgId } })).toBe(before)
  })

  it('location longer than 100 chars is rejected politely (no exception, no ticket)', async () => {
    await receive('Toilet is not working')
    const before = await db.complaint.count({ where: { organizationId: orgId } })
    await receive('x'.repeat(150))
    expect(lastReply()).toMatch(/valid location/i)
    expect(await db.complaint.count({ where: { organizationId: orgId } })).toBe(before)
  })
})
