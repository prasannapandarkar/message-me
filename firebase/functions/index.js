import { initializeApp } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { setGlobalOptions } from 'firebase-functions/v2'
import { onDocumentDeleted } from 'firebase-functions/v2/firestore'
import { onSchedule } from 'firebase-functions/v2/scheduler'

initializeApp()
setGlobalOptions({ region: process.env.FUNCTION_REGION || 'us-central1', maxInstances: 5 })

const DAY = 24 * 60 * 60 * 1000

// Runs for both manual deletion and Firestore TTL deletion.
export const cleanUpMessage = onDocumentDeleted({ document: 'chats/{chatId}/messages/{messageId}', retry: true }, async event => {
  const { chatId, messageId } = event.params
  const chat = getFirestore().doc(`chats/${chatId}`)
  await getStorage().bucket().file(`chats/${chatId}/attachments/${messageId}`).delete({ ignoreNotFound: true })
  await Promise.all(['attachments', 'uploads', 'messageSeen'].map(name => chat.collection(name).doc(messageId).delete()))
})

// Firestore TTL can lag, so delete expired messages promptly as well.
export const deleteExpiredMessages = onSchedule('every 15 minutes', async () => {
  const db = getFirestore()
  const expired = await db.collectionGroup('messages').where('expiresAt', '<=', Timestamp.now()).limit(400).get()
  if (expired.empty) return
  const batch = db.batch()
  expired.docs.forEach(item => batch.delete(item.ref))
  await batch.commit()
})

// Upload tickets expire after an hour. Process old tickets in bounded batches
// so cleanup does not need to scan the entire Storage bucket.
export const deleteOrphanedUploads = onSchedule({ schedule: 'every 60 minutes', timeoutSeconds: 540 }, async () => {
  const bucket = getStorage().bucket()
  const db = getFirestore()
  const cutoff = Timestamp.fromMillis(Date.now() - DAY)
  const tickets = await db.collectionGroup('uploads').where('createdAt', '<=', cutoff).limit(400).get()
  for (const ticket of tickets.docs) {
    const chat = ticket.ref.parent.parent
    if (!chat) continue
    if (!(await chat.collection('messages').doc(ticket.id).get()).exists) {
      await bucket.file(`${chat.path}/attachments/${ticket.id}`).delete({ ignoreNotFound: true })
    }
    await ticket.ref.delete()
  }
})
