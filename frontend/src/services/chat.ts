import type { User } from 'firebase/auth'
import {
  Bytes, collection, doc, documentId, getDoc, limit, onSnapshot, orderBy, query, serverTimestamp, startAfter,
  setDoc, Timestamp, where, writeBatch, type Unsubscribe,
} from 'firebase/firestore'
import { firestore, firebaseStorage } from './firebase'
import { getBytes, ref, uploadBytes } from 'firebase/storage'
import { getDevice, listDevices, localDevice, publicDevice } from './devices'
import { openMessage, sealMessage } from './sealed'
import { decryptAttachment, decryptLegacyImage, encryptAttachment, attachmentBody, parseAttachmentBody, parseImageBody, safeType, type AttachmentKey, type ImageKey } from './attachment'
import { commitWithQuota } from './quota'
import { decodeContent, encodeContent, type ReplyQuote } from './message-content'

export type Profile = { uid: string; email: string; displayName: string }
export type Chat = {
  id: string
  participants: string[]
  lastMessageAt: Timestamp | null
  lastMessage: { messageId: string; senderId: string; text?: string } | null
  groupName?: string
  createdBy?: string; admins?: string[]
}
export type ChatMessage = {
  id: string; senderId: string; text: string; createdAt: Timestamp | null
  image?: ImageKey; attachment?: AttachmentKey
  reply?: ReplyQuote; editedAt?: Timestamp; expiresAt?: Timestamp; forwarded?: boolean
  security: 'verified' | 'first-use' | 'unverified' | 'legacy' | 'unavailable'
}
type StoredMessage = { senderId: string; senderDeviceId?: string; version?: number; sealed?: string; text?: string; createdAt: Timestamp | null; editedAt?: Timestamp; expiresAt?: Timestamp }

const pendingProfiles = new Map<string, Promise<Profile>>()

export function registerProfile(user: User, refreshToken = false): Promise<Profile> {
  // Development remounts and concurrent callers can request the same profile.
  const key = `${user.uid}:${refreshToken}`
  const pending = pendingProfiles.get(key)
  if (pending) return pending
  const request = registerProfileOnce(user, refreshToken).finally(() => {
    if (pendingProfiles.get(key) === request) pendingProfiles.delete(key)
  })
  pendingProfiles.set(key, request)
  return request
}

async function registerProfileOnce(user: User, refreshToken: boolean): Promise<Profile> {
  if (!user.email || !user.emailVerified) throw new Error('A verified Google email is required.')
  const token = await user.getIdTokenResult(refreshToken)
  if (token.claims.aud !== firestore.app.options.projectId) {
    throw new Error('Your sign-in and Firestore belong to different Firebase projects. Check the frontend configuration.')
  }
  if (token.signInProvider !== 'google.com' || token.claims.email_verified !== true) {
    throw new Error('Sign out and sign in with a verified Google account to set up your profile.')
  }
  const existing = await getDoc(doc(firestore, 'users', user.uid))
  const savedName = existing.exists() ? existing.data().displayName as string : ''
  const profile: Profile = {
    uid: user.uid,
    email: user.email.toLowerCase(),
    displayName: (savedName?.trim() || user.displayName?.trim() || user.email.split('@')[0]).slice(0, 80),
  }
  const batch = writeBatch(firestore)
  batch.set(doc(firestore, 'users', user.uid), profile)
  batch.set(doc(firestore, 'directory', profile.email), profile)
  try { await batch.commit() }
  catch (error) { throw profileWriteError('profile and email directory', error) }
  return profile
}

export async function saveProfile(profile: Profile, displayName: string): Promise<Profile> {
  const name = displayName.trim()
  if (!name || name.length > 80) throw new Error('Enter a name between 1 and 80 characters.')
  const updated = { ...profile, displayName: name }
  const batch = writeBatch(firestore)
  batch.set(doc(firestore, 'users', profile.uid), updated)
  batch.set(doc(firestore, 'directory', profile.email), updated)
  await batch.commit()
  return updated
}

function profileWriteError(stage: string, error: unknown): Error {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown'
  return new Error(`Firestore rejected the ${stage} write (${code}). Check the deployed rules, then retry.`)
}

export async function findByEmail(email: string): Promise<Profile | null> {
  const normalized = email.trim().toLowerCase()
  if (!/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(normalized)) throw new Error('Enter a valid email address.')
  const result = await getDoc(doc(firestore, 'directory', normalized))
  return result.exists() ? result.data() as Profile : null
}

export function watchProfile(uid: string, next: (profile: Profile) => void, fail: (error: Error) => void): Unsubscribe {
  return onSnapshot(doc(firestore, 'users', uid), (result) => {
    if (result.exists()) next(result.data() as Profile)
  }, fail)
}

export async function openChat(uid: string, otherUid: string): Promise<string> {
  if (uid === otherUid) throw new Error('Choose another account to start a chat.')
  const participants = [uid, otherUid].sort()
  const id = participants.join(':')
  const ref = doc(firestore, 'chats', id)
  const existing = await getDoc(ref)
  if (!existing.exists()) {
    try {
      await setDoc(ref, {
        participants, createdAt: serverTimestamp(), lastMessageAt: serverTimestamp(), lastMessage: null,
      })
    } catch (error) {
      // Another tab or the other participant may have created the chat concurrently.
      if (!(await getDoc(ref)).exists()) throw error
    }
  }
  return id
}

export async function createGroup(uid: string, members: string[], name: string): Promise<string> {
  const participants = [...new Set([uid, ...members])].sort()
  if (participants.length < 3 || participants.length > 8 || !name.trim() || name.trim().length > 60) {
    throw new Error('Groups require a name and 3–8 unique members.')
  }
  const ref = doc(collection(firestore, 'chats'))
  const batch = writeBatch(firestore)
  batch.set(ref, { participants: [uid], admins: [uid], groupName: name.trim(), createdBy: uid, createdAt: serverTimestamp(), lastMessageAt: serverTimestamp(), lastMessage: null })
  for (const member of participants.filter(id => id !== uid)) {
    batch.set(doc(firestore, 'users', member, 'groupInvites', ref.id), { groupName: name.trim(), invitedBy: uid, createdAt: serverTimestamp() })
  }
  await batch.commit()
  return ref.id
}

export function watchChats(uid: string, next: (chats: Chat[]) => void, fail: (error: Error) => void): Unsubscribe {
  const q = query(collection(firestore, 'chats'), where('participants', 'array-contains', uid), limit(100))
  return onSnapshot(q, (snapshot) => {
    const chats = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as Chat)
    chats.sort((a, b) => (b.lastMessageAt?.toMillis() ?? 0) - (a.lastMessageAt?.toMillis() ?? 0))
    next(chats)
  }, fail)
}

export function watchMessages(chatId: string, uid: string, next: (messages: ChatMessage[]) => void, fail: (error: Error) => void, before?: ChatMessage, onlyId?: string): Unsubscribe {
  const base = collection(firestore, 'chats', chatId, 'messages')
  const q = onlyId ? query(base, where(documentId(), '==', onlyId), limit(1)) : before?.createdAt
    ? query(base, orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'), startAfter(before.createdAt, before.id), limit(100))
    : query(base, orderBy('createdAt', 'desc'), limit(100))
  let generation = 0
  let active = true
  const senderKeys = new Map<string, ReturnType<typeof getDevice>>()
  const unsubscribe = onSnapshot(q, (snapshot) => {
    const currentGeneration = ++generation
    void (async () => {
      const local = await localDevice(uid)
      const current = publicDevice(local)
      const messages = await Promise.all(snapshot.docs.map(async (item): Promise<ChatMessage> => {
        const data = item.data() as StoredMessage
        const base = { id: item.id, senderId: data.senderId, createdAt: data.createdAt, editedAt: data.editedAt, expiresAt: data.expiresAt }
        if (data.version !== 2 || !data.sealed || !data.senderDeviceId) {
          return { ...base, text: data.text ?? 'Message unavailable.', security: 'legacy' }
        }
        try {
          const key = `${data.senderId}:${data.senderDeviceId}`
          let sender = senderKeys.get(key)
          if (!sender) {
            sender = getDevice(data.senderId, data.senderDeviceId, current)
            senderKeys.set(key, sender)
          }
          const device = await sender
          const text = await openMessage(data.sealed, {
            chatId, messageId: item.id, senderId: data.senderId, senderDeviceId: data.senderDeviceId,
          }, device, local)
          const content = decodeContent(text)
          const attachment = parseAttachmentBody(content.text)
          const image = attachment ? null : parseImageBody(content.text)
          return { ...base, text: (image || attachment) ? '' : content.text, reply: content.reply, forwarded: content.forwarded, ...(image && { image }), ...(attachment && { attachment }), security: device.verified ? 'verified' : 'unverified' }
        } catch {
          return { ...base, text: 'Encrypted message unavailable on this device.', security: 'unavailable' }
        }
      }))
      if (active && currentGeneration === generation) next(messages.reverse())
    })().catch((error: Error) => { if (active) fail(error) })
  }, fail)
  return () => { active = false; unsubscribe() }
}

export async function loadAttachment(chatId: string, messageId: string, value: AttachmentKey): Promise<Blob> {
  let encrypted: Uint8Array
  try { encrypted = new Uint8Array(await getBytes(ref(firebaseStorage, `chats/${chatId}/attachments/${messageId}`), 100 * 1024 * 1024 + 16)) }
  catch (error) {
    const legacy = await getDoc(doc(firestore, 'chats', chatId, 'attachments', messageId))
    if (!legacy.exists()) throw error
    encrypted = (legacy.data().data as Bytes).toUint8Array()
  }
  return new Blob([await decryptAttachment(encrypted, value, chatId, messageId)], { type: safeType(value.type) })
}
export async function loadImage(chatId: string, messageId: string, image: ImageKey): Promise<Blob> {
  const result = await getDoc(doc(firestore, 'chats', chatId, 'attachments', messageId))
  if (!result.exists()) throw new Error('The image was deleted.')
  const data = await decryptLegacyImage((result.data().data as Bytes).toUint8Array(), image, chatId, messageId)
  return new Blob([data], { type: 'image/jpeg' })
}

async function sealForChat(chatId: string, messageId: string, uid: string, participants: string[], body: string) {
  const local = await localDevice(uid)
  const current = publicDevice(local)
  const devicesByUser = await Promise.all(participants.map(participant => listDevices(participant, current)))
  if (devicesByUser.some(devices => devices.length === 0)) throw new Error('A participant has no active encryption device yet.')
  const devices = devicesByUser.flat()
  if (!devices.some(device => device.uid === uid && device.id === local.id)) throw new Error('This device is no longer active.')
  if (devices.some(device => !device.verified)) throw new Error('Verify new or additional devices in the chat’s security panel before sending.')
  const sealed = await sealMessage(body, { chatId, messageId, senderId: uid, senderDeviceId: local.id }, local.keys, devices)
  if (sealed.length > 100000) throw new Error('The encrypted message exceeds the size limit.')
  return { sealed, senderDeviceId: local.id }
}

export async function editMessage(chatId: string, uid: string, participants: string[], message: ChatMessage, text: string) {
  if (message.senderId !== uid || message.attachment || message.image || !text.trim() || text.trim().length > 4000) throw new Error('Invalid message edit.')
  const encrypted = await sealForChat(chatId, message.id, uid, participants, encodeContent(text.trim(), message.reply, message.forwarded))
  await commitWithQuota('messageUsage', uid, `${chatId}/${message.id}`, batch => {
    batch.update(doc(firestore, 'chats', chatId, 'messages', message.id), { ...encrypted, editedAt: serverTimestamp() })
  })
}

export async function sendMessage(chatId: string, uid: string, participants: string[], content: string | { data: Uint8Array<ArrayBuffer>; file: File }, options: { reply?: ReplyQuote; lifetime?: number; forwarded?: boolean } = {}): Promise<void> {
  const text = typeof content === 'string' ? content.trim() : ''
  if (typeof content === 'string' && (!text || text.length > 4000)) throw new Error('Messages must contain 1–4,000 characters.')
  const chat = doc(firestore, 'chats', chatId)
  const message = doc(collection(chat, 'messages'))
  const attachment = typeof content === 'string' ? null : await encryptAttachment(content.data, chatId, message.id, content.file)
  const body = attachment ? encodeContent(attachmentBody(attachment.attachment), undefined, options.forwarded) : encodeContent(text, options.reply, options.forwarded)
  const encrypted = await sealForChat(chatId, message.id, uid, participants, body)
  if (attachment) {
    const size = attachment.data.byteLength
    await commitWithQuota('uploadUsage', uid, `${chatId}/${message.id}`, batch => {
      batch.set(doc(chat, 'uploads', message.id), { senderId: uid, size, createdAt: serverTimestamp() })
    }, size)
    await uploadBytes(ref(firebaseStorage, `chats/${chatId}/attachments/${message.id}`), attachment.data, { contentType: 'application/octet-stream' })
  }
  await commitWithQuota('messageUsage', uid, `${chatId}/${message.id}`, batch => {
    batch.set(message, { version: 2, senderId: uid, ...encrypted, createdAt: serverTimestamp(),
      ...(options.lifetime && { expiresAt: Timestamp.fromMillis(Date.now() + options.lifetime * 1000) }) })
    batch.update(chat, {
      lastMessageAt: serverTimestamp(),
      lastMessage: { messageId: message.id, senderId: uid },
    })
  })
}
