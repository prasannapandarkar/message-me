// Generic end-to-end encrypted file attachments. File keys and metadata are carried only
// inside the existing signed, recipient-encrypted message envelope.
export type AttachmentKey = { key: string; iv: string; name: string; type: string; size: number }
export type ImageKey = { key: string; iv: string }
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024
const SAFE_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'video/mp4', 'video/webm', 'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg',
  'application/pdf',
])

export function safeType(type: string): string {
  const base = type.toLowerCase().split(';')[0].trim()
  return SAFE_TYPES.has(base) ? base : 'application/octet-stream'
}
const PREFIX = '\u0000attachment:'
const LEGACY_IMAGE_PREFIX = '\u0000image:'
const toBase64 = (bytes: Uint8Array) => { let binary = ''; for (let i=0;i<bytes.length;i+=0x8000) binary += String.fromCharCode(...bytes.subarray(i,i+0x8000)); return btoa(binary) }
const fromBase64 = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0))
const context = (chatId: string, messageId: string) => new TextEncoder().encode(`message-me-attachment-v1:${chatId}:${messageId}`)
export const attachmentBody = (value: AttachmentKey) => PREFIX + JSON.stringify(value)
export function parseAttachmentBody(text: string): AttachmentKey | null {
  if (!text.startsWith(PREFIX)) return null
  const v = JSON.parse(text.slice(PREFIX.length)) as AttachmentKey
  if (typeof v.key !== 'string' || typeof v.iv !== 'string' || typeof v.name !== 'string' || typeof v.type !== 'string' || !Number.isSafeInteger(v.size) || v.size < 0) throw new Error('Invalid encrypted attachment metadata.')
  return v
}
export function parseImageBody(text: string): ImageKey | null {
  if (!text.startsWith(LEGACY_IMAGE_PREFIX)) return null
  return JSON.parse(text.slice(LEGACY_IMAGE_PREFIX.length)) as ImageKey
}
export async function encryptAttachment(data: Uint8Array<ArrayBuffer>, chatId: string, messageId: string, file: Pick<File,'name'|'type'>) {
  if (data.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('Files must be 100 MB or smaller.')
  const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context(chatId,messageId)},key,data)
  return {data:new Uint8Array(encrypted) as Uint8Array<ArrayBuffer>, attachment:{key:toBase64(new Uint8Array(await crypto.subtle.exportKey('raw',key))),iv:toBase64(iv),name:file.name.slice(0,240),type:file.type||'application/octet-stream',size:data.byteLength} satisfies AttachmentKey}
}
export async function decryptAttachment(data: Uint8Array, value: Pick<AttachmentKey,'key'|'iv'>, chatId: string, messageId: string) {
  const key = await crypto.subtle.importKey('raw',fromBase64(value.key),'AES-GCM',false,['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:fromBase64(value.iv),additionalData:context(chatId,messageId)},key,new Uint8Array(data))) as Uint8Array<ArrayBuffer>
}

/** Legacy image ciphertext used the original chatId:messageId AAD. */
export async function decryptLegacyImage(data: Uint8Array, image: ImageKey, chatId: string, messageId: string) {
  const key = await crypto.subtle.importKey('raw', fromBase64(image.key), 'AES-GCM', false, ['decrypt'])
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(image.iv), additionalData: new TextEncoder().encode(`${chatId}:${messageId}`) }, key, new Uint8Array(data))
  return new Uint8Array(clear) as Uint8Array<ArrayBuffer>
}
