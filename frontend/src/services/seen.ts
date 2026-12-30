import { doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore'
import { firestore } from './firebase'

const seenRef = (chatId: string, id: string) => doc(firestore, 'chats', chatId, 'messageSeen', id)
export async function markMessageSeen(chatId: string, id: string) {
  const ref = seenRef(chatId, id)
  await runTransaction(firestore, async transaction => {
    const snapshot = await transaction.get(ref)
    if (!snapshot.exists()) transaction.set(ref, { seenAt: serverTimestamp() })
  })
}
export async function canEditMessage(chatId: string, id: string, createdAt: number): Promise<boolean> {
  if (Date.now() >= createdAt + 3600000) return false
  const snapshot = await getDoc(seenRef(chatId, id))
  const seenAt = snapshot.data()?.seenAt?.toMillis?.()
  return typeof seenAt !== 'number' || Date.now() < seenAt + 120000
}
