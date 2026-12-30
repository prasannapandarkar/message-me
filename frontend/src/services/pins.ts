import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, writeBatch, type Unsubscribe } from 'firebase/firestore'
import { firestore } from './firebase'

const pinRef = (chatId: string) => doc(firestore, 'chats', chatId, 'pins', 'current')
export function watchPin(chatId: string, next: (id: string | null) => void, fail: (error: Error) => void): Unsubscribe {
  return onSnapshot(pinRef(chatId), snapshot => next(snapshot.data()?.messageId ?? null), fail)
}
export function pinMessage(chatId: string, messageId: string, uid: string) {
  return setDoc(pinRef(chatId), { messageId, uid, updatedAt: serverTimestamp() })
}
export function unpinMessage(chatId: string) { return deleteDoc(pinRef(chatId)) }
export function deleteMessages(chatId: string, ids: string[]) {
  const batch = writeBatch(firestore)
  for (const id of ids) {
    batch.delete(doc(firestore, 'chats', chatId, 'messages', id))
    batch.delete(doc(firestore, 'chats', chatId, 'attachments', id))
  }
  return batch.commit()
}
