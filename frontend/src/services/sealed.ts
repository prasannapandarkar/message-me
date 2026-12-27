import {
  CompactSign, GeneralEncrypt, compactVerify, generalDecrypt, importJWK,
  type GeneralJWE, type JWK,
} from 'jose'

export type DeviceKeys = {
  encryptionPrivate: CryptoKey
  signingPrivate: CryptoKey
  encryptionPublic: string
  signingPublic: string
}
export type PublicDevice = {
  uid: string
  id: string
  encryptionPublic: string
  signingPublic: string
}
export type MessageContext = { chatId: string; messageId: string; senderId: string; senderDeviceId: string }

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const ec = { name: 'ECDH', namedCurve: 'P-256' } as const
const signing = { name: 'ECDSA', namedCurve: 'P-256' } as const

function publicJwk(key: JWK): string {
  if (key.kty !== 'EC' || key.crv !== 'P-256' || !key.x || !key.y || key.d) {
    throw new Error('Invalid device public key.')
  }
  return JSON.stringify({ kty: key.kty, crv: key.crv, x: key.x, y: key.y })
}

function parsePublic(value: string): JWK {
  const parsed = JSON.parse(value) as JWK
  if (publicJwk(parsed) !== value) throw new Error('Invalid device public key.')
  return parsed
}

export async function generateDeviceKeys(): Promise<DeviceKeys> {
  const encryption = await crypto.subtle.generateKey(ec, false, ['deriveBits'])
  const signature = await crypto.subtle.generateKey(signing, false, ['sign', 'verify'])
  return {
    encryptionPrivate: encryption.privateKey,
    signingPrivate: signature.privateKey,
    encryptionPublic: publicJwk(await crypto.subtle.exportKey('jwk', encryption.publicKey)),
    signingPublic: publicJwk(await crypto.subtle.exportKey('jwk', signature.publicKey)),
  }
}

export async function safetyCode(device: PublicDevice): Promise<string> {
  const bytes = encoder.encode(JSON.stringify([
    'message-me-device-v2', device.uid, device.id, device.encryptionPublic, device.signingPublic,
  ]))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('').match(/.{1,4}/g)!.join(' ')
}

export async function sealMessage(
  text: string, context: MessageContext, keys: DeviceKeys, recipients: PublicDevice[],
): Promise<string> {
  if (!recipients.length || recipients.length > 20) throw new Error('Invalid recipient device count.')
  const encryptor = new GeneralEncrypt(encoder.encode(text)).setProtectedHeader({
    enc: 'A256GCM', typ: 'message-me+jwe', v: 2, cid: context.chatId, mid: context.messageId,
    sender: context.senderId, device: context.senderDeviceId,
  })
  for (const device of recipients) {
    const key = await importJWK(parsePublic(device.encryptionPublic), 'ECDH-ES+A256KW')
    encryptor.addRecipient(key).setUnprotectedHeader({ alg: 'ECDH-ES+A256KW', kid: `${device.uid}:${device.id}` })
  }
  const encrypted = await encryptor.encrypt()
  return new CompactSign(encoder.encode(JSON.stringify(encrypted)))
    .setProtectedHeader({ alg: 'ES256', typ: 'message-me+jws', kid: context.senderDeviceId })
    .sign(keys.signingPrivate)
}

export async function openMessage(
  sealed: string, context: MessageContext, sender: PublicDevice, local: { uid: string; id: string; keys: DeviceKeys },
): Promise<string> {
  const verifyKey = await importJWK(parsePublic(sender.signingPublic), 'ES256')
  const verified = await compactVerify(sealed, verifyKey, { algorithms: ['ES256'] })
  if (verified.protectedHeader.typ !== 'message-me+jws' || verified.protectedHeader.kid !== context.senderDeviceId) {
    throw new Error('Invalid message signature header.')
  }
  const jwe = JSON.parse(decoder.decode(verified.payload)) as GeneralJWE
  const recipients = jwe.recipients.filter((recipient) => recipient.header?.kid === `${local.uid}:${local.id}`)
  if (recipients.length !== 1) throw new Error('This message was not encrypted for this device.')
  const result = await generalDecrypt({ ...jwe, recipients }, local.keys.encryptionPrivate, {
    keyManagementAlgorithms: ['ECDH-ES+A256KW'], contentEncryptionAlgorithms: ['A256GCM'],
  })
  const header = result.protectedHeader
  if (header?.typ !== 'message-me+jwe' || header.v !== 2 || header.cid !== context.chatId
    || header.mid !== context.messageId || header.sender !== context.senderId || header.device !== context.senderDeviceId) {
    throw new Error('Message context does not match.')
  }
  return decoder.decode(result.plaintext)
}
