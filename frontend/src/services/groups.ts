import { arrayUnion, collection, doc, onSnapshot, query, limit, serverTimestamp, setDoc, updateDoc, writeBatch, type Unsubscribe } from 'firebase/firestore'
import { firestore } from './firebase'

export type GroupInvite = { id: string; groupName: string; invitedBy: string }
export function watchInvites(uid: string, next: (invites: GroupInvite[]) => void, fail: (error: Error) => void): Unsubscribe {
  return onSnapshot(query(collection(firestore, 'users', uid, 'groupInvites'), limit(100)), snapshot =>
    next(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as GroupInvite))), fail)
}
export async function respondInvite(uid: string, groupId: string, accept: boolean) {
  const batch = writeBatch(firestore)
  if (accept) batch.update(doc(firestore, 'chats', groupId), { participants: arrayUnion(uid) })
  batch.delete(doc(firestore, 'users', uid, 'groupInvites', groupId))
  await batch.commit()
}
export async function inviteMember(groupId: string, uid: string, groupName: string, admin: string) {
  await setDoc(doc(firestore, 'users', uid, 'groupInvites', groupId), { groupName, invitedBy: admin, createdAt: serverTimestamp() })
}
export async function promoteMember(groupId: string, uid: string) {
  await updateDoc(doc(firestore, 'chats', groupId), { admins: arrayUnion(uid) })
}
export async function leaveGroup(groupId: string, uid: string, participants: string[], admins: string[]) {
  const remaining = participants.filter(id => id !== uid)
  const nextAdmins = admins.filter(id => id !== uid)
  if (!nextAdmins.length && remaining.length) nextAdmins.push(remaining[0])
  await updateDoc(doc(firestore, 'chats', groupId), { participants: remaining, admins: nextAdmins })
}
