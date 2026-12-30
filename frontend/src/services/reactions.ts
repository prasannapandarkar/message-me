import { collection, deleteDoc, doc, limit, onSnapshot, query, setDoc, where, type Unsubscribe } from 'firebase/firestore'
import { firestore } from './firebase'

export const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏', '🔥', '👏', '😍', '🎉', '👀', '👎'] as const
export type Reaction = { messageId: string; uid: string; emoji: string }

export function watchReactions(chatId: string, ids: string[], next: (items: Reaction[]) => void, fail: (error: Error) => void): Unsubscribe {
  const groups: Reaction[][] = []
  const stops: Unsubscribe[] = []
  for (let offset = 0; offset < ids.length; offset += 30) {
    const index = groups.length
    groups.push([])
    const q = query(collection(firestore, 'chats', chatId, 'reactions'), where('messageId', 'in', ids.slice(offset, offset + 30)), limit(240))
    stops.push(onSnapshot(q, snapshot => {
      groups[index] = snapshot.docs.map(item => item.data() as Reaction)
      next(groups.flat())
    }, fail))
  }
  return () => stops.forEach(stop => stop())
}

export function changeReaction(chatId: string, messageId: string, uid: string, emoji: string, remove: boolean): Promise<void> {
  const ref = doc(firestore, 'chats', chatId, 'reactions', `${uid}_${messageId}`)
  return remove ? deleteDoc(ref) : setDoc(ref, { messageId, uid, emoji })
}
