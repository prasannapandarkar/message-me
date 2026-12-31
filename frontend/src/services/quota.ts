import { doc, getDocFromServer, serverTimestamp, type WriteBatch, writeBatch } from 'firebase/firestore'
import { firestore } from './firebase'

type Usage = { day: number; count: number; bytes?: number }

// Commits `write` together with the counter update the security rules require.
// Retries cover the one-message-per-second limit, concurrent tabs and a device
// clock that is on the other side of UTC midnight from the server.
export async function commitWithQuota(
  kind: 'messageUsage' | 'uploadUsage', uid: string, last: string, write: (batch: WriteBatch) => void, bytes = 0,
): Promise<void> {
  const ref = doc(firestore, kind, uid)
  let failure: unknown
  for (const offset of [0, 0, -1, 1]) {
    const usage = (await getDocFromServer(ref)).data() as Usage | undefined
    const day = Math.floor(Date.now() / 86400000) + offset
    const same = usage?.day === day
    const batch = writeBatch(firestore)
    write(batch)
    batch.set(ref, {
      day, count: same ? usage.count + 1 : 1, last, updatedAt: serverTimestamp(),
      ...(kind === 'uploadUsage' && { bytes: (same ? usage.bytes ?? 0 : 0) + bytes }),
    })
    try { return await batch.commit() }
    catch (error) {
      if ((error as { code?: string }).code !== 'permission-denied') throw error
      failure = error
      await new Promise(resolve => setTimeout(resolve, 1100))
    }
  }
  throw new Error('Send was rejected. You may have reached today’s message or upload limit.', { cause: failure })
}
