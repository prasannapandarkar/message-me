import { after, before, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { Bytes, collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore'

let env
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-message-me',
    firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
  })
  await env.clearFirestore()
})
after(async () => { await env?.cleanup() })

function account(uid) {
  return env.authenticatedContext(uid, {
    email: `${uid}@gmail.com`, email_verified: true,
    firebase: { sign_in_provider: 'google.com', identities: { 'google.com': [uid] } },
  }).firestore()
}
async function register(db, uid) {
  const profile = { uid, email: `${uid}@gmail.com`, displayName: uid }
  const batch = writeBatch(db)
  batch.set(doc(db, 'users', uid), profile)
  batch.set(doc(db, 'directory', profile.email), profile)
  return batch.commit()
}
async function send(db, senderId, text) {
  const batch = writeBatch(db)
  const messageId = 'ABCDEFGHIJKLMNOPQRST'
  batch.set(doc(db, 'chats', 'alice:bob', 'messages', messageId), {
    version: 2, senderId, senderDeviceId: senderId[0].repeat(32),
    sealed: text, createdAt: serverTimestamp(),
  })
  batch.update(doc(db, 'chats', 'alice:bob'), {
    lastMessageAt: serverTimestamp(), lastMessage: { messageId, senderId },
  })
  return batch.commit()
}

test('Google users can register and exchange messages only within their chat', async () => {
  const alice = account('alice')
  const bob = account('bob')
  const outsider = account('outsider')
  await assertSucceeds(register(alice, 'alice'))
  await assertSucceeds(register(bob, 'bob'))
  await assertSucceeds(register(outsider, 'outsider'))
  await assertSucceeds(setDoc(doc(alice, 'users', 'alice'), { uid: 'alice', email: 'alice@gmail.com', displayName: 'Alice Updated' }))
  await assertSucceeds(setDoc(doc(alice, 'directory', 'alice@gmail.com'), { uid: 'alice', email: 'alice@gmail.com', displayName: 'Alice Updated' }))
  await assertFails(setDoc(doc(alice, 'directory', 'bob@gmail.com'), { uid: 'alice', email: 'bob@gmail.com', displayName: 'Impostor' }))
  const device = { encryptionPublic: 'A'.repeat(120), signingPublic: 'B'.repeat(120), active: true }
  await assertSucceeds(setDoc(doc(alice, 'users', 'alice', 'devices', 'a'.repeat(32)), { ...device, createdAt: serverTimestamp() }))
  await assertSucceeds(setDoc(doc(bob, 'users', 'bob', 'devices', 'b'.repeat(32)), { ...device, createdAt: serverTimestamp() }))
  await assertFails(setDoc(doc(outsider, 'users', 'alice', 'devices', 'c'.repeat(32)), { ...device, createdAt: serverTimestamp() }))
  await assertFails(updateDoc(doc(alice, 'users', 'alice', 'devices', 'a'.repeat(32)), { signingPublic: 'C'.repeat(120) }))
  await assertFails(setDoc(doc(outsider, 'users', 'alice'), { uid: 'alice', email: 'alice@gmail.com', displayName: 'Impostor' }))
  await assertSucceeds(getDoc(doc(alice, 'directory', 'bob@gmail.com')))
  await assertFails(getDocs(query(collection(alice, 'directory'), limit(10))))
  const chat = doc(alice, 'chats', 'alice:bob')
  await assertSucceeds(setDoc(chat, {
    participants: ['alice', 'bob'], createdAt: serverTimestamp(), lastMessageAt: serverTimestamp(), lastMessage: null,
  }))
  await assertSucceeds(send(alice, 'alice', 'abc.def.ghi'))
  await assertSucceeds(getDocs(query(collection(bob, 'chats'), where('participants', 'array-contains', 'bob'), limit(100))))
  await assertSucceeds(getDoc(doc(bob, 'chats', 'alice:bob', 'messages', 'ABCDEFGHIJKLMNOPQRST')))
  const received = await getDoc(doc(bob, 'chats', 'alice:bob', 'messages', 'ABCDEFGHIJKLMNOPQRST'))
  const position = { lastReadAt: received.data().createdAt, lastReadId: received.id }
  await assertSucceeds(setDoc(doc(bob, 'users', 'bob', 'chatReads', 'alice:bob'), position))
  await assertSucceeds(getDoc(doc(bob, 'users', 'bob', 'chatReads', 'alice:bob')))
  await assertSucceeds(getDoc(doc(alice, 'users', 'bob', 'chatReads', 'alice:bob')))
  await assertFails(getDoc(doc(outsider, 'users', 'bob', 'chatReads', 'alice:bob')))
  const delivery = { lastDeliveredAt: position.lastReadAt, lastDeliveredId: position.lastReadId }
  await assertSucceeds(setDoc(doc(bob, 'users', 'bob', 'chatDeliveries', 'alice:bob'), delivery))
  await assertSucceeds(getDoc(doc(alice, 'users', 'bob', 'chatDeliveries', 'alice:bob')))
  await assertFails(setDoc(doc(alice, 'users', 'alice', 'chatDeliveries', 'alice:bob'), delivery))
  await assertFails(getDoc(doc(outsider, 'users', 'bob', 'chatDeliveries', 'alice:bob')))
  const typing = doc(bob, 'chats', 'alice:bob', 'typing', 'bob')
  await assertSucceeds(setDoc(typing, { updatedAt: serverTimestamp() }))
  await assertSucceeds(getDoc(doc(alice, 'chats', 'alice:bob', 'typing', 'bob')))
  await assertFails(setDoc(doc(alice, 'chats', 'alice:bob', 'typing', 'bob'), { updatedAt: serverTimestamp() }))
  await assertFails(getDoc(doc(outsider, 'chats', 'alice:bob', 'typing', 'bob')))
  await assertSucceeds(deleteDoc(typing))
  await assertFails(setDoc(doc(outsider, 'users', 'bob', 'chatReads', 'alice:bob'), position))
  await assertFails(setDoc(doc(outsider, 'users', 'outsider', 'chatReads', 'alice:bob'), position))
  await assertFails(setDoc(doc(bob, 'users', 'bob', 'chatReads', 'alice:bob'), {
    ...position, lastReadAt: serverTimestamp(),
  }))
  await assertFails(getDoc(doc(outsider, 'chats', 'alice:bob')))
  await assertFails(getDoc(doc(outsider, 'chats', 'alice:bob', 'messages', 'ABCDEFGHIJKLMNOPQRST')))
  await assertFails(send(outsider, 'outsider', 'abc.def.ghi'))
  await assertFails(send(bob, 'alice', 'abc.def.ghi'))
  await assertFails(setDoc(doc(bob, 'chats', 'alice:bob', 'messages', 'QRSTUVWXYZabcdefghij'), {
    senderId: 'bob', text: 'Unencrypted write', createdAt: serverTimestamp(),
  }))
})

test('users can delete their own messages and clear chats only for themselves', async () => {
  const alice = account('alice')
  const bob = account('bob')
  const outsider = account('outsider')
  const message = (db) => doc(db, 'chats', 'alice:bob', 'messages', 'ABCDEFGHIJKLMNOPQRST')
  const marker = (db, uid) => doc(db, 'users', uid, 'chatClears', 'alice:bob')

  await assertSucceeds(getDoc(marker(alice, 'alice')))
  await assertSucceeds(setDoc(marker(alice, 'alice'), { clearedAt: serverTimestamp(), hidden: true }))
  await assertSucceeds(updateDoc(marker(alice, 'alice'), { hidden: false }))
  await assertFails(updateDoc(marker(alice, 'alice'), { clearedAt: new Date(0) }))
  await assertFails(getDoc(marker(bob, 'alice')))
  await assertFails(setDoc(marker(bob, 'alice'), { clearedAt: serverTimestamp(), hidden: true }))
  await assertFails(setDoc(marker(outsider, 'outsider'), { clearedAt: serverTimestamp(), hidden: true }))

  await assertFails(deleteDoc(message(bob)))
  await assertFails(deleteDoc(message(outsider)))
  await assertFails(deleteDoc(doc(alice, 'chats', 'alice:bob')))
  await assertSucceeds(deleteDoc(message(alice)))
})

test('images are stored only with their message and removed only by the sender', async () => {
  const alice = account('alice')
  const bob = account('bob')
  const outsider = account('outsider')
  const id = 'IMAGEIMAGEIMAGE12345'
  const file = (db) => doc(db, 'chats', 'alice:bob', 'attachments', id)
  const message = (db) => doc(db, 'chats', 'alice:bob', 'messages', id)
  const payload = (size) => ({ senderId: 'alice', data: Bytes.fromUint8Array(new Uint8Array(size)), createdAt: serverTimestamp() })
  const sendImage = (size) => {
    const batch = writeBatch(alice)
    batch.set(message(alice), { version: 2, senderId: 'alice', senderDeviceId: 'a'.repeat(32), sealed: 'abc.def.ghi', createdAt: serverTimestamp() })
    batch.set(file(alice), payload(size))
    batch.update(doc(alice, 'chats', 'alice:bob'), { lastMessageAt: serverTimestamp(), lastMessage: { messageId: id, senderId: 'alice' } })
    return batch.commit()
  }

  await assertFails(setDoc(file(alice), payload(10)))
  await assertFails(sendImage(700001))
  await assertSucceeds(sendImage(700000))
  await assertSucceeds(getDoc(file(bob)))
  await assertFails(getDoc(file(outsider)))
  await assertFails(deleteDoc(file(bob)))
  const removal = writeBatch(alice)
  removal.delete(message(alice))
  removal.delete(file(alice))
  await assertSucceeds(removal.commit())
  // Deleting a text message also sends a delete for an attachment that does not exist.
  await assertSucceeds(deleteDoc(doc(alice, 'chats', 'alice:bob', 'attachments', 'NOATTACHMENT12345678')))
})
