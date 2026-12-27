import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateDeviceKeys, openMessage, safetyCode, sealMessage } from '../src/services/sealed.ts'

test('signed encrypted messages open only for the intended device and context', async () => {
  const aliceKeys = await generateDeviceKeys()
  const bobKeys = await generateDeviceKeys()
  const strangerKeys = await generateDeviceKeys()
  const device = (uid, id, keys) => ({ uid, id, encryptionPublic: keys.encryptionPublic, signingPublic: keys.signingPublic })
  const alice = device('alice', 'a', aliceKeys)
  const bob = device('bob', 'b', bobKeys)
  const context = { chatId: 'alice:bob', messageId: 'message1', senderId: 'alice', senderDeviceId: 'a' }
  const sealed = await sealMessage('Private hello', context, aliceKeys, [alice, bob])
  assert.ok(!sealed.includes('Private hello'))
  assert.equal(await openMessage(sealed, context, alice, { uid: 'bob', id: 'b', keys: bobKeys }), 'Private hello')
  assert.equal(await openMessage(sealed, context, alice, { uid: 'alice', id: 'a', keys: aliceKeys }), 'Private hello')
  await assert.rejects(openMessage(sealed, { ...context, chatId: 'other' }, alice, { uid: 'bob', id: 'b', keys: bobKeys }))
  await assert.rejects(openMessage(sealed, context, alice, { uid: 'stranger', id: 'c', keys: strangerKeys }))
  await assert.rejects(openMessage(sealed, context, device('alice', 'a', strangerKeys), { uid: 'bob', id: 'b', keys: bobKeys }))
  const parts = sealed.split('.')
  parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1)
  await assert.rejects(openMessage(parts.join('.'), context, alice, { uid: 'bob', id: 'b', keys: bobKeys }))
  assert.equal(await safetyCode(alice), await safetyCode(alice))
  assert.notEqual(await safetyCode(alice), await safetyCode(device('alice', 'a', strangerKeys)))
  await assert.rejects(crypto.subtle.exportKey('jwk', aliceKeys.encryptionPrivate))
})
