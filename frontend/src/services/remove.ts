import { doc, onSnapshot, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch, type Unsubscribe } from 'firebase/firestore'
import { firestore } from './firebase'

// Per-user marker: messages up to clearedAt are hidden for this user only.
export type ChatClear = { clearedAt: Timestamp; hidden: boolean }

const clearRef = (uid: string, chatId: string) => doc(firestore, 'users', uid, 'chatClears', chatId)

export function watchChatClear(uid: string, chatId: string, next: (value: ChatClear | null) => void, fail: (error: Error) => void): Unsubscribe {
  return onSnapshot(clearRef(uid, chatId), (snapshot) => {
    next((snapshot.data({ serverTimestamps: 'estimate' }) as ChatClear | undefined) ?? null)
  }, fail)
}

export function clearChat(uid: string, chatId: string, hidden: boolean): Promise<void> {
  return setDoc(clearRef(uid, chatId), { clearedAt: serverTimestamp(), hidden })
}

export function showChat(uid: string, chatId: string): Promise<void> {
  return updateDoc(clearRef(uid, chatId), { hidden: false })
}

export function deleteMessage(chatId: string, messageId: string): Promise<void> {
  // The attachment, if there is one, shares the message ID.
  const batch = writeBatch(firestore)
  batch.delete(doc(firestore, 'chats', chatId, 'messages', messageId))
  batch.delete(doc(firestore, 'chats', chatId, 'attachments', messageId))
  return batch.commit()
}

export function isCleared(at: Timestamp | null, clear: ChatClear | null | undefined): boolean {
  if (!at || !clear) return false
  return at.seconds < clear.clearedAt.seconds
    || (at.seconds === clear.clearedAt.seconds && at.nanoseconds <= clear.clearedAt.nanoseconds)
}
