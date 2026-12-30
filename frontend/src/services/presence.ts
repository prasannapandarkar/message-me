import { doc, onSnapshot, serverTimestamp, setDoc, Timestamp, updateDoc, type Unsubscribe } from 'firebase/firestore'
import { firestore } from './firebase'

const presenceRef = (uid: string) => doc(firestore, 'presence', uid)
export function watchPresence(uid: string, next: (enabled: boolean, online: boolean) => void): Unsubscribe {
  let enabled = false
  let updated = 0
  const refresh = () => next(enabled, enabled && Date.now() - updated < 120000)
  const stop = onSnapshot(presenceRef(uid), snapshot => {
    enabled = snapshot.data()?.enabled === true
    updated = snapshot.data()?.updatedAt?.toMillis?.() ?? 0
    refresh()
  }, () => next(false, false))
  const timer = window.setInterval(refresh, 30000)
  return () => { stop(); window.clearInterval(timer) }
}

export function setPresenceSharing(uid: string, enabled: boolean) {
  return setDoc(presenceRef(uid), { enabled, updatedAt: enabled ? serverTimestamp() : Timestamp.fromMillis(0) })
}
export function heartbeat(uid: string) {
  return updateDoc(presenceRef(uid), { updatedAt: serverTimestamp() }).catch(() => {})
}
