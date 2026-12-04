/**
 * Pure (database-free) helpers for the WhatsApp bot: smarter intent detection,
 * location extraction, Hindi/Hinglish support and deterministic reply variety.
 * Kept separate from bot.ts so it can be unit tested without a database.
 */

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** Deterministic pick: the same inbound text always maps to the same variant (retry-safe). */
export function pickVariant<T>(variants: readonly T[], seed: string): T {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return variants[h % variants.length]
}

// -----------------------------------------------------------------------------
// Hindi / Hinglish complaint phrases (romanised + Devanagari)
// -----------------------------------------------------------------------------

const HINGLISH_PROBLEM_PATTERNS: RegExp[] = [
  /\b(nahi|nahin|nhi|nai)\s+(chal|chalta|chalti|aa|aata|aati|ho|mil|mila|mili|kaam|khul|khulta|khulti)/,
  /\b(kharab|kharaab|toot|tut|tuta|tuti|band\s+hai|band\s+ho|kaam\s+nahi|leak\s+ho|bahut\s+ganda|ganda|gandagi|badbu|badboo)\b/,
  /\b(pani|paani|bijli|light|current|wifi|internet|lift|nal|tanki)\b.*\b(nahi|nhi|band|kharab|cut|gayi|gaya|problem)\b/,
  /\b(shikayat|shikayet|samasya|dikkat|pareshani)\b/,
  /(काम नहीं|खराब|बंद|नहीं आ|शिकायत|समस्या|दिक्कत|टूट|पानी नहीं|बिजली नहीं)/,
]

export function isHinglishProblem(text: string): boolean {
  const n = normalize(text)
  return HINGLISH_PROBLEM_PATTERNS.some((p) => p.test(n))
}

// -----------------------------------------------------------------------------
// Emergency detection → CRITICAL priority hints and a safety advisory
// -----------------------------------------------------------------------------

const EMERGENCY_PATTERN =
  /\b(fire|smoke|gas leak|gas smell|short circuit|sparking|electric shock|electrocut\w*|shock|flood\w*|collapse\w*|injur\w*|bleeding|ambulance|snake|stuck in (?:the )?lift|trapped|fainted|unconscious|threat\w*|harass\w*)\b/

export function isEmergency(text: string): boolean {
  return EMERGENCY_PATTERN.test(normalize(text))
}

export const EMERGENCY_ADVISORY =
  '🚨 This sounds urgent. If anyone is in danger, please call your local emergency number (112 in India) right away. We are flagging your complaint as high priority.'

// -----------------------------------------------------------------------------
// Location extraction ("AC not working in Block A room 102")
// -----------------------------------------------------------------------------

const LOCATION_WORDS =
  'block|room|floor|building|bldg|hostel|wing|tower|flat|apartment|apt|office|hall|lab|library|canteen|campus|gate|parking|cafeteria|ward|lobby|reception|corridor|basement|terrace|cabin|bay|sector|lane|street|road|colony|nagar|layout|stage|washroom|bathroom|classroom|mess|gym|ground|department|dept'

const LOCATION_WORD_RE = new RegExp(`\\b(?:${LOCATION_WORDS})\\b`, 'i')

/**
 * Splits a message into an issue and a location when the customer gives both.
 * Returns null when no location can be confidently extracted.
 */
export function extractLocation(text: string): { issue: string; location: string } | null {
  const raw = text.trim().replace(/\s+/g, ' ')

  // 1. Explicit "... in/at/near <place>" tail that contains a location word or a room number.
  const tail = raw.match(
    /^(.*?)[\s,;-]+\b(?:in|at|near|inside|outside|on|from|of)\b\s+(?:the\s+)?(.{2,80}?)[.!]*$/i,
  )
  if (tail) {
    const candidate = tail[2].trim()
    if (
      LOCATION_WORD_RE.test(candidate) ||
      /\b(?:room|rm|flat|cabin)\s*#?\s*\d+[a-z]?\b/i.test(candidate)
    ) {
      const issue = tail[1].trim().replace(/[,;-]+$/, '').trim()
      if (issue.length >= 3) return { issue, location: tidyLocation(candidate) }
    }
  }

  // 2. A trailing "Block A, Room 102" style fragment after the issue sentence.
  const trailing = raw.match(
    new RegExp(`^(.*?[a-z])[\\s,;-]+((?:${LOCATION_WORDS})\\s*#?[a-z0-9-]+(?:[\\s,]+(?:${LOCATION_WORDS})\\s*#?[a-z0-9-]+)*)[.!]*$`, 'i'),
  )
  if (trailing && trailing[1].trim().length >= 3) {
    return { issue: trailing[1].trim(), location: tidyLocation(trailing[2]) }
  }

  return null
}

function tidyLocation(value: string): string {
  const cleaned = value.replace(/\s+/g, ' ').replace(/^[,\s]+|[,\s.!]+$/g, '')
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1, 100)
}

// -----------------------------------------------------------------------------
// Extra (non-complaint) intents so the bot answers the *actual* question
// -----------------------------------------------------------------------------

export type ExtraIntent =
  | 'IDENTITY'
  | 'HOURS'
  | 'CONTACT'
  | 'HUMAN'
  | 'THANKS_FOR_HELP'
  | 'PRICING'
  | 'LANGUAGE'
  | 'ANGRY'
  | 'WHERE_IS_MY_COMPLAINT'

export function detectExtraIntent(text: string): ExtraIntent | null {
  const n = normalize(text)

  if (/\b(who are you|what are you|are you (a )?(bot|human|real|robot|ai)|your name|what is smartserve|what do you do)\b/.test(n)) return 'IDENTITY'
  if (/\b(talk|speak|connect|chat)\b.*\b(human|person|agent|staff|someone|executive|representative|manager)\b/.test(n) || /\b(human|real person|live agent|customer care|customer support executive)\b/.test(n)) return 'HUMAN'
  if (/\b(working hours|office hours|open(ing)? (time|hours)|timing|timings|when (do|are) you (open|close)|are you open|closing time)\b/.test(n)) return 'HOURS'
  if (/\b(contact (number|no|details|info)|phone number|helpline|call you|email address|your (email|number|address)|how (can|do) i contact)\b/.test(n)) return 'CONTACT'
  if (/\b(price|pricing|cost|charges?|fees?|how much)\b/.test(n)) return 'PRICING'
  if (/\b(hindi|english|tamil|telugu|kannada|marathi|bengali|gujarati|language)\b/.test(n) && /\b(speak|talk|reply|support|available|in)\b/.test(n)) return 'LANGUAGE'
  if (/\b(still (waiting|pending|unresolved|not (resolved|fixed|done|solved))|no (one|body) (has )?(responded|replied|came|called)|nobody (came|responded|replied)|no response|no update|why (is|are) (it|you|this) (so )?(late|delayed|taking)|taking too long|waiting (since|for)|worst|useless|pathetic|disgusting|unacceptable|fed up)\b/.test(n)) return 'ANGRY'
  if (/\b(where is my (complaint|ticket)|my (complaint|ticket) (status|update)|any update|update (on|about) my)\b/.test(n)) return 'WHERE_IS_MY_COMPLAINT'
  if (/\b(thank(s| you)? (for|so much)|thanks a lot|very helpful|great help)\b/.test(n)) return 'THANKS_FOR_HELP'
  return null
}

export function replyForExtraIntent(intent: ExtraIntent, seed: string, name = ''): string {
  const hello = name ? ` ${name}` : ''
  switch (intent) {
    case 'IDENTITY':
      return pickVariant(
        [
          `I'm SmartServe's automated assistant 🤖. I register your complaints as tickets, track their progress, and connect you with the right team. Just describe the problem, e.g. "water leakage in Block B".`,
          `I'm an automated support assistant for this organization. I can log a complaint, check a ticket (STATUS SS-10001) or take your feedback. A human team member handles every ticket I create.`,
        ],
        seed,
      )
    case 'HUMAN':
      return `Sure${hello}. I've noted that you'd like to speak with a person. Our staff can read this chat and will reply here as soon as they are available. If your issue is not yet registered, describe it now and I'll create a ticket so it gets assigned faster.`
    case 'HOURS':
      return `Our team monitors tickets round the clock, and every complaint is tracked against a service-level deadline. You can report an issue any time by just describing it here.`
    case 'CONTACT':
      return `You're already in the fastest channel 🙂. Describe your issue here and I'll create a ticket and notify the right team. If you want a person to follow up, say "talk to a human".`
    case 'PRICING':
      return `I can only help with complaints and ticket tracking here, and I don't have pricing details. If you tell me what you need, I can register it as a request for our team to answer.`
    case 'LANGUAGE':
      return `You can write to me in English, Hindi or Hinglish (for example "pani nahi aa raha, Block B"). I'll understand and reply in English.`
    case 'ANGRY':
      return `I'm sorry about the delay${hello}, that's frustrating. Send STATUS followed by your ticket number (e.g. STATUS SS-10001) and I'll tell you exactly where it stands. If it is already overdue, our system escalates it automatically, and you can also say "talk to a human" for a staff follow-up.`
    case 'WHERE_IS_MY_COMPLAINT':
      return `Send STATUS on its own to see your latest tickets, or STATUS SS-10001 (with your ticket number) for a specific one.`
    case 'THANKS_FOR_HELP':
      return pickVariant(
        [
          `You're welcome${hello}! 😊 Message us anytime you need anything else.`,
          `Glad I could help${hello}. If anything else comes up, just describe it here.`,
          `Happy to help${hello}! We're here whenever you need us.`,
        ],
        seed,
      )
  }
}

// -----------------------------------------------------------------------------
// Varied greeting / acknowledgement / fallback
// -----------------------------------------------------------------------------

export function greetingReply(name: string, seed: string): string {
  const who = name ? ` ${name}` : ''
  return pickVariant(
    [
      `Hello${who}! 👋 Welcome to SmartServe.\n\nTell me what's wrong (e.g. "AC not working in Block A, Room 102") and I'll register a ticket. You can also send STATUS to track a ticket, or HELP for all options.`,
      `Hello${who}! How can I help today?\n\n📝 Describe a problem to register a complaint\n🔍 Send STATUS to check your tickets\n⭐ Send RATE SS-10001 5 to rate a resolved one`,
      `Hello${who}! 🙏 Namaste, I'm SmartServe's assistant. Describe your issue (English, Hindi or Hinglish) and I'll create a ticket with a reference number for you.`,
    ],
    seed,
  )
}

export function acknowledgementReply(seed: string): string {
  return pickVariant(
    [
      'You\'re welcome! Message us anytime you need help with something.',
      'Glad to help! If anything else comes up, just describe it here.',
      'Anytime! We\'re here if you need to report or track an issue.',
      'Thanks for reaching out. Have a great day!',
    ],
    seed,
  )
}

/** A fallback that quotes what the customer said so it never feels like canned text. */
export function fallbackReply(text: string, seed: string): string {
  const snippet = text.trim().replace(/\s+/g, ' ').slice(0, 60)
  return pickVariant(
    [
      `I'm not sure what you mean by "${snippet}". If it's a problem you'd like fixed, tell me what is wrong and where (for example "tap leaking in Block B"). Or send HELP to see what I can do.`,
      `I couldn't match "${snippet}" to a request yet. To register a complaint, describe the issue and its location. To track one, send STATUS.`,
      `Hmm, "${snippet}" isn't something I can act on directly. Could you describe the problem you're facing? I'll turn it into a ticket.`,
    ],
    seed,
  )
}
