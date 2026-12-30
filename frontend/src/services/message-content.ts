export type ReplyQuote = { id: string; senderId: string; text: string }
const PREFIX = '\u0000message-me-content:'

export function encodeContent(text: string, reply?: ReplyQuote, forwarded = false): string {
  return reply || forwarded ? PREFIX + JSON.stringify({ text, reply, forwarded }) : text
}

export function decodeContent(body: string): { text: string; reply?: ReplyQuote; forwarded?: boolean } {
  if (!body.startsWith(PREFIX)) return { text: body }
  const value = JSON.parse(body.slice(PREFIX.length))
  if (typeof value.text !== 'string' || (value.reply && (typeof value.reply.id !== 'string' ||
      typeof value.reply.senderId !== 'string' || typeof value.reply.text !== 'string'))) throw new Error('Invalid reply.')
  return { text: value.text, reply: value.reply, forwarded: value.forwarded === true }
}
