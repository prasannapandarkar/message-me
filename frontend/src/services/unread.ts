import {
  collection, doc, limit, onSnapshot, orderBy, query, runTransaction, Timestamp, where, type Unsubscribe,
} from 'firebase/firestore'
import { firestore } from './firebase'

export type ReadPosition = { at: Timestamp; id: string }
export type Unread = { count: number; latest: ReadPosition | null; incoming: ReadPosition | null }

export function comparePositions(a: ReadPosition, b: ReadPosition): number {
  return a.at.seconds - b.at.seconds || a.at.nanoseconds - b.at.nanoseconds || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export function watchUnread(chatId: string, uid: string, clearedAt: Timestamp | null, next: (value: Unread) => void, fail: (error: Error) => void): Unsubscribe {
  let stopMessages: Unsubscribe | undefined
  const stopPosition = onSnapshot(doc(firestore, 'users', uid, 'chatReads', chatId), (position) => {
    stopMessages?.()
    const data = position.data() as { lastReadAt: Timestamp; lastReadId: string } | undefined
    let read = data ? { at: data.lastReadAt, id: data.lastReadId } : { at: Timestamp.fromMillis(0), id: '' }
    // Cleared messages never count as unread.
    if (clearedAt && comparePositions({ at: clearedAt, id: '' }, read) > 0) read = { at: clearedAt, id: '' }
    const messages = query(collection(firestore, 'chats', chatId, 'messages'),
      where('createdAt', '>=', read.at), orderBy('createdAt', 'desc'), limit(100))
    stopMessages = onSnapshot(messages, (snapshot) => {
      const newer = snapshot.docs.flatMap((item) => {
        const value = item.data()
        if (!(value.createdAt instanceof Timestamp)) return []
        const point = { at: value.createdAt, id: item.id }
        return comparePositions(point, read) > 0 ? [{ point, senderId: value.senderId as string }] : []
      })
      const incoming = newer.filter((item) => item.senderId !== uid)
      next({ count: incoming.length, latest: newer[0]?.point ?? null, incoming: incoming[0]?.point ?? null })
    }, fail)
  }, fail)
  return () => { stopPosition(); stopMessages?.() }
}

export async function markChatRead(chatId: string, uid: string, position: ReadPosition): Promise<void> {
  const ref = doc(firestore, 'users', uid, 'chatReads', chatId)
  await runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(ref)
    const data = snapshot.data() as { lastReadAt: Timestamp; lastReadId: string } | undefined
    if (data && comparePositions(position, { at: data.lastReadAt, id: data.lastReadId }) <= 0) return
    transaction.set(ref, { lastReadAt: position.at, lastReadId: position.id })
  })
}

export async function markChatDelivered(chatId: string, uid: string, position: ReadPosition): Promise<void> {
  const ref = doc(firestore, 'users', uid, 'chatDeliveries', chatId)
  await runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(ref)
    const data = snapshot.data() as { lastDeliveredAt: Timestamp; lastDeliveredId: string } | undefined
    if (data && comparePositions(position, { at: data.lastDeliveredAt, id: data.lastDeliveredId }) <= 0) return
    transaction.set(ref, { lastDeliveredAt: position.at, lastDeliveredId: position.id })
  })
}

export type PeerReceipts = { read: ReadPosition | null; delivered: ReadPosition | null }

export function watchPeerReceipts(chatId: string, peerUid: string, next: (value: PeerReceipts) => void, fail: (error: Error) => void): Unsubscribe {
  let value: PeerReceipts = { read: null, delivered: null }
  const stopRead = onSnapshot(doc(firestore, 'users', peerUid, 'chatReads', chatId), (snapshot) => {
    const data = snapshot.data() as { lastReadAt: Timestamp; lastReadId: string } | undefined
    value = { ...value, read: data ? { at: data.lastReadAt, id: data.lastReadId } : null }
    next(value)
  }, fail)
  const stopDelivered = onSnapshot(doc(firestore, 'users', peerUid, 'chatDeliveries', chatId), (snapshot) => {
    const data = snapshot.data() as { lastDeliveredAt: Timestamp; lastDeliveredId: string } | undefined
    value = { ...value, delivered: data ? { at: data.lastDeliveredAt, id: data.lastDeliveredId } : null }
    next(value)
  }, fail)
  return () => { stopRead(); stopDelivered() }
}
