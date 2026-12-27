import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, Timestamp, type Unsubscribe } from 'firebase/firestore'
import { firestore } from './firebase'

const TYPING_LIFETIME = 8000

export function setTyping(chatId: string, uid: string): void {
  void setDoc(doc(firestore, 'chats', chatId, 'typing', uid), { updatedAt: serverTimestamp() }).catch(() => {})
}

export function clearTyping(chatId: string, uid: string): void {
  void deleteDoc(doc(firestore, 'chats', chatId, 'typing', uid)).catch(() => {})
}

export function watchTyping(chatId: string, peerUid: string, next: (typing: boolean) => void): Unsubscribe {
  let updatedAt: Timestamp | null = null
  const refresh = () => next(updatedAt !== null && Date.now() - updatedAt.toMillis() < TYPING_LIFETIME)
  const stop = onSnapshot(doc(firestore, 'chats', chatId, 'typing', peerUid), (snapshot) => {
    const value = snapshot.data()?.updatedAt
    updatedAt = value instanceof Timestamp ? value : null
    refresh()
  }, () => { updatedAt = null; refresh() })
  const timer = window.setInterval(refresh, 1000)
  return () => { stop(); window.clearInterval(timer) }
}
