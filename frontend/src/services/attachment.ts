// Images are encrypted with a fresh AES-GCM key. That key travels inside the end-to-end encrypted message.
export type ImageKey = { key: string; iv: string }

const PREFIX = '\u0000image:'
export const MAX_ATTACHMENT_BYTES = 700_000

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
const context = (chatId: string, messageId: string) => new TextEncoder().encode(`${chatId}:${messageId}`)

export const imageBody = (image: ImageKey) => PREFIX + JSON.stringify(image)

export function parseImageBody(text: string): ImageKey | null {
  if (!text.startsWith(PREFIX)) return null
  const value = JSON.parse(text.slice(PREFIX.length)) as ImageKey
  return { key: value.key, iv: value.iv }
}

export async function encryptAttachment(data: Uint8Array<ArrayBuffer>, chatId: string, messageId: string) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(chatId, messageId) }, key, data)
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key))
  return { data: new Uint8Array(encrypted), image: { key: toBase64(raw), iv: toBase64(iv) } }
}

export async function decryptAttachment(data: Uint8Array, image: ImageKey, chatId: string, messageId: string) {
  const key = await crypto.subtle.importKey('raw', fromBase64(image.key), 'AES-GCM', false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(image.iv), additionalData: context(chatId, messageId) }, key, new Uint8Array(data),
  ))
}

// Resizing and re-encoding keeps the file small and drops metadata such as location.
export async function compressImage(file: File): Promise<Uint8Array<ArrayBuffer>> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.')
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This image format is not supported.') })
  try {
    for (const [side, quality] of [[1600, 0.85], [1280, 0.75], [1024, 0.65], [800, 0.55]]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const draw = canvas.getContext('2d')!
      draw.fillStyle = '#fff'
      draw.fillRect(0, 0, canvas.width, canvas.height)
      draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
      // Leave room for the 16-byte AES-GCM tag.
      if (blob && blob.size <= MAX_ATTACHMENT_BYTES - 16) return new Uint8Array(await blob.arrayBuffer())
    }
    throw new Error('This image is too large to send.')
  } finally { bitmap.close() }
}
