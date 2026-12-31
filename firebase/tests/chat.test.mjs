import { after, before, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { Bytes, collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch } from 'firebase/firestore'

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

test('Akshay credits can only be spent in increments of four by their owner', async () => {
  const alice = account('credit-alice')
  const bob = account('credit-bob')
  const ref = doc(alice, 'akshayCredits', 'credit-alice')
  const now = new Date()
  const period = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }
  await assertSucceeds(getDoc(ref))
  await assertFails(setDoc(ref, { ...period, remaining: 20 }))
  await assertFails(setDoc(ref, { ...period, remaining: 16, extra: true }))
  await assertSucceeds(setDoc(ref, { ...period, remaining: 16 }))
  await assertFails(getDoc(doc(bob, 'akshayCredits', 'credit-alice')))
  await assertFails(updateDoc(doc(bob, 'akshayCredits', 'credit-alice'), { remaining: 12 }))
  await assertFails(updateDoc(ref, { remaining: 20 }))
  for (const remaining of [12, 8, 4, 0]) await assertSucceeds(updateDoc(ref, { remaining }))
  await assertFails(updateDoc(ref, { remaining: -4 }))
  await assertFails(deleteDoc(ref))
})

test('groups, edits, expiry and private presence settings respect ownership', async () => {
  const alice = account('group-alice'), bob = account('group-bob'), carol = account('group-carol')
  await Promise.all([register(alice, 'group-alice'), register(bob, 'group-bob'), register(carol, 'group-carol')])
  const group = 'ABCDEFGHIJKLMNOPQRST'
  const data = { participants: ['group-alice'], admins: ['group-alice'], groupName: 'Friends', createdBy: 'group-alice', createdAt: serverTimestamp(), lastMessageAt: serverTimestamp(), lastMessage: null }
  const create = writeBatch(alice)
  create.set(doc(alice, 'chats', group), data)
  for (const uid of ['group-bob', 'group-carol']) create.set(doc(alice, 'users', uid, 'groupInvites', group), {
    groupName: 'Friends', invitedBy: 'group-alice', createdAt: serverTimestamp(),
  })
  await assertSucceeds(create.commit())
  await assertFails(updateDoc(doc(bob, 'chats', group), { participants: ['group-alice', 'group-bob'] }))
  for (const [db, uid] of [[bob, 'group-bob'], [carol, 'group-carol']]) {
    const join = writeBatch(db)
    join.update(doc(db, 'chats', group), { participants: uid === 'group-bob' ? ['group-alice', uid] : ['group-alice', 'group-bob', uid] })
    join.delete(doc(db, 'users', uid, 'groupInvites', group))
    await assertSucceeds(join.commit())
  }
  await assertSucceeds(updateDoc(doc(alice, 'chats', group), { admins: ['group-alice', 'group-bob'] }))
  await assertFails(updateDoc(doc(carol, 'chats', group), { admins: ['group-alice', 'group-bob', 'group-carol'] }))
  await assertFails(updateDoc(doc(bob, 'chats', group), { participants: ['group-bob'] }))
  const deviceId = 'a'.repeat(32)
  await assertSucceeds(setDoc(doc(alice, 'users', 'group-alice', 'devices', deviceId), {
    encryptionPublic: 'A'.repeat(120), signingPublic: 'B'.repeat(120), active: true, createdAt: serverTimestamp(),
  }))
  const batch = writeBatch(alice)
  const messageId = 'BCDEFGHIJKLMNOPQRSTU'
  const message = doc(alice, 'chats', group, 'messages', messageId)
  await quota(batch, alice, 'group-alice', group, messageId)
  batch.set(message, { version: 2, senderId: 'group-alice', senderDeviceId: deviceId, sealed: 'abc.def.ghi', createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 3600000) })
  batch.update(doc(alice, 'chats', group), { lastMessageAt: serverTimestamp(), lastMessage: { messageId, senderId: 'group-alice' } })
  await assertSucceeds(batch.commit())
  const edit = async () => {
    await new Promise(resolve => setTimeout(resolve, 1100))
    const change = writeBatch(alice)
    await quota(change, alice, 'group-alice', group, messageId)
    change.update(message, { sealed: 'abc.def.xyz', editedAt: serverTimestamp() })
    return change.commit()
  }
  await assertFails(updateDoc(message, { sealed: 'abc.def.xyz', editedAt: serverTimestamp() }))
  await assertSucceeds(edit())
  const seen = doc(bob, 'chats', group, 'messageSeen', messageId)
  await assertFails(setDoc(doc(alice, 'chats', group, 'messageSeen', messageId), { seenAt: serverTimestamp() }))
  await assertSucceeds(setDoc(seen, { seenAt: serverTimestamp() }))
  await assertSucceeds(edit())
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'chats', group, 'messageSeen', messageId), { seenAt: Timestamp.fromMillis(Date.now() - 180000) })
  })
  await assertFails(updateDoc(message, { sealed: 'abc.def.ghi', editedAt: serverTimestamp() }))
  await assertFails(updateDoc(doc(bob, 'chats', group, 'messages', messageId), { sealed: 'abc.def.xyz', editedAt: serverTimestamp() }))
  await assertFails(updateDoc(message, { expiresAt: Timestamp.fromMillis(Date.now() + 86400000) }))
  const monthly = writeBatch(alice)
  const monthlyId = 'CDEFGHIJKLMNOPQRSTUV'
  await quota(monthly, alice, 'group-alice', group, monthlyId)
  monthly.set(doc(alice, 'chats', group, 'messages', monthlyId), {
    version: 2, senderId: 'group-alice', senderDeviceId: deviceId, sealed: 'abc.def.ghi',
    createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 30 * 86400000),
  })
  monthly.update(doc(alice, 'chats', group), { lastMessageAt: serverTimestamp(), lastMessage: { messageId: monthlyId, senderId: 'group-alice' } })
  await assertSucceeds(monthly.commit())
  const presence = doc(alice, 'presence', 'group-alice')
  await assertSucceeds(setDoc(presence, { enabled: true, updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(doc(bob, 'presence', 'group-alice'), { enabled: true, updatedAt: serverTimestamp() }))
  await assertSucceeds(setDoc(presence, { enabled: false, updatedAt: Timestamp.fromMillis(0) }))
  await assertSucceeds(updateDoc(doc(carol, 'chats', group), { participants: ['group-alice', 'group-bob'], admins: ['group-alice', 'group-bob'] }))
  await assertSucceeds(updateDoc(doc(alice, 'chats', group), { participants: ['group-bob'], admins: ['group-bob'] }))
})
// The counter write that must accompany every message.
async function quota(batch, db, uid, chatId, messageId) {
  await new Promise(resolve => setTimeout(resolve, 1100))
  const ref = doc(db, 'messageUsage', uid)
  const usage = (await getDoc(ref).catch(() => null))?.data()
  batch.set(ref, { day: Math.floor(Date.now() / 86400000), count: (usage?.count ?? 0) + 1, last: `${chatId}/${messageId}`, updatedAt: serverTimestamp() })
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
  await quota(batch, db, senderId, 'alice:bob', messageId)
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
  const pin = doc(alice, 'chats', 'alice:bob', 'pins', 'current')
  await assertSucceeds(setDoc(pin, { messageId: 'ABCDEFGHIJKLMNOPQRST', uid: 'alice', updatedAt: serverTimestamp() }))
  await assertFails(getDoc(doc(outsider, 'chats', 'alice:bob', 'pins', 'current')))
  await assertFails(setDoc(doc(bob, 'chats', 'alice:bob', 'pins', 'current'), { messageId: 'ZZZZZZZZZZZZZZZZZZZZ', uid: 'bob', updatedAt: serverTimestamp() }))
  await assertSucceeds(deleteDoc(doc(bob, 'chats', 'alice:bob', 'pins', 'current')))
  const reaction = doc(alice, 'chats', 'alice:bob', 'reactions', 'alice_ABCDEFGHIJKLMNOPQRST')
  const reactionData = { uid: 'alice', messageId: 'ABCDEFGHIJKLMNOPQRST', emoji: '👍' }
  await assertSucceeds(setDoc(reaction, reactionData))
  await assertSucceeds(updateDoc(reaction, { emoji: '❤️' }))
  await assertSucceeds(updateDoc(reaction, { emoji: '🔥' }))
  await assertFails(updateDoc(reaction, { emoji: 'invalid' }))
  await assertFails(deleteDoc(doc(bob, 'chats', 'alice:bob', 'reactions', 'alice_ABCDEFGHIJKLMNOPQRST')))
  await assertFails(getDoc(doc(outsider, 'chats', 'alice:bob', 'reactions', 'alice_ABCDEFGHIJKLMNOPQRST')))
  await assertSucceeds(getDocs(query(collection(bob, 'chats', 'alice:bob', 'reactions'), where('messageId', 'in', ['ABCDEFGHIJKLMNOPQRST']), limit(60))))
  await assertSucceeds(deleteDoc(reaction))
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

test('messages require a quota write and respect the daily limit', async () => {
  const alice = account('alice')
  const id = 'QUOTAQUOTAQUOTA12345'
  const build = () => {
    const batch = writeBatch(alice)
    batch.set(doc(alice, 'chats', 'alice:bob', 'messages', id), { version: 2, senderId: 'alice', senderDeviceId: 'a'.repeat(32), sealed: 'abc.def.ghi', createdAt: serverTimestamp() })
    batch.update(doc(alice, 'chats', 'alice:bob'), { lastMessageAt: serverTimestamp(), lastMessage: { messageId: id, senderId: 'alice' } })
    return batch
  }
  await assertFails(build().commit())
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'messageUsage', 'alice'), { day: Math.floor(Date.now() / 86400000), count: 1000, last: 'x', updatedAt: Timestamp.fromMillis(0) })
  })
  const over = build()
  await quota(over, alice, 'alice', 'alice:bob', id)
  await assertFails(over.commit())
})

test('upload tickets require a matching quota write; legacy uploads are closed', async () => {
  const alice = account('alice'), outsider = account('outsider')
  const id = 'UPLOADUPLOADUPLOAD12'
  const ticket = db => doc(db, 'chats', 'alice:bob', 'uploads', id)
  const reserve = (size, counted = size) => {
    const batch = writeBatch(alice)
    batch.set(ticket(alice), { senderId: 'alice', size, createdAt: serverTimestamp() })
    batch.set(doc(alice, 'uploadUsage', 'alice'), { day: Math.floor(Date.now() / 86400000), count: 1, bytes: counted, last: `alice:bob/${id}`, updatedAt: serverTimestamp() })
    return batch.commit()
  }
  await assertFails(setDoc(ticket(alice), { senderId: 'alice', size: 10, createdAt: serverTimestamp() }))
  await assertFails(reserve(1000, 1))
  await assertSucceeds(reserve(1000))
  await assertFails(getDoc(ticket(outsider)))
  await assertFails(deleteDoc(ticket(alice)))
  await assertFails(setDoc(doc(alice, 'chats', 'alice:bob', 'attachments', id), { senderId: 'alice', data: Bytes.fromUint8Array(new Uint8Array(10)), createdAt: serverTimestamp() }))
})

test('presence is visible only to accounts sharing a direct chat', async () => {
  await assertSucceeds(setDoc(doc(account('alice'), 'presence', 'alice'), { enabled: true, updatedAt: serverTimestamp() }))
  await assertSucceeds(getDoc(doc(account('bob'), 'presence', 'alice')))
  await assertFails(getDoc(doc(account('outsider'), 'presence', 'alice')))
})

test('rapid counter updates and excess upload quotas are rejected', async () => {
  const alice = account('alice')
  const day = Math.floor(Date.now() / 86400000)
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore()
    await setDoc(doc(db, 'messageUsage', 'alice'), { day, count: 1, last: 'first', updatedAt: Timestamp.fromMillis(Date.now() + 60000) })
    await setDoc(doc(db, 'uploadUsage', 'alice'), { day, count: 50, bytes: 500 * 1024 * 1024, last: 'first', updatedAt: Timestamp.fromMillis(0) })
  })
  await assertFails(updateDoc(doc(alice, 'messageUsage', 'alice'), { count: 2, last: 'second', updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(doc(alice, 'uploadUsage', 'alice'), { count: 51, bytes: 500 * 1024 * 1024 + 1, last: 'second', updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(doc(alice, 'uploadUsage', 'alice'), { count: 50, bytes: 1, last: 'second', updatedAt: serverTimestamp() }))
})
