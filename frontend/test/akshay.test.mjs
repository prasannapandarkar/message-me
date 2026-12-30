import test from 'node:test'
import assert from 'node:assert/strict'
import { handleAkshay } from '../server/akshay.mjs'

function request(messages, token = 'test-token') {
  return new Request('http://localhost/api/akshay', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ messages }),
  })
}
const prompt = [{ role: 'user', text: 'Hello' }]
const options = {
  apiKey: 'test-key', verifyToken: async () => 'test-user',
  creditStore: () => ({ balance: async () => 20, spend: async () => ({ remaining: 16, spent: true }) }),
}

test('requires configuration and authentication', async () => {
  assert.equal((await handleAkshay(request(prompt), { apiKey: '' })).status, 503)
  assert.equal((await handleAkshay(request(prompt, ''), options)).status, 401)
  assert.equal((await handleAkshay(request(prompt), { ...options, verifyToken: async () => { throw Error() } })).status, 401)
})

test('validates conversation roles and length', async () => {
  assert.equal((await handleAkshay(request([{ role: 'model', text: 'Hello' }]), options)).status, 400)
  assert.equal((await handleAkshay(request([{ role: 'user', text: 'a'.repeat(4001) }]), options)).status, 400)
})

test('sends only assistant conversation to Gemini and returns text', async () => {
  const response = await handleAkshay(request(prompt), {
    ...options,
    fetchImpl: async (url, init) => {
      assert.match(url, /gemini-3\.1-flash-lite:generateContent$/)
      assert.equal(init.headers['x-goog-api-key'], 'test-key')
      assert.deepEqual(JSON.parse(init.body).contents, [{ role: 'user', parts: [{ text: 'Hello' }] }])
      return Response.json({ candidates: [{ content: { parts: [{ text: 'Hi!' }] } }] })
    },
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { text: 'Hi!', remaining: 16 })
})

test('reports balance and blocks exhausted credits before calling Gemini', async () => {
  const balance = await handleAkshay(new Request('http://localhost/api/akshay', {
    headers: { authorization: 'Bearer test-token' },
  }), options)
  assert.deepEqual(await balance.json(), { remaining: 20, monthly: 20, cost: 4 })
  const response = await handleAkshay(request(prompt), {
    ...options, creditStore: () => ({ spend: async () => ({ remaining: 0, spent: false }) }),
    fetchImpl: async () => { throw Error('Gemini must not be called') },
  })
  assert.equal(response.status, 402)
  assert.equal((await response.json()).remaining, 0)
})

test('fails closed when credit storage is unavailable', async () => {
  const response = await handleAkshay(request(prompt), {
    ...options, creditStore: () => ({ spend: async () => { throw Error() } }),
  })
  assert.equal(response.status, 503)
})

test('handles provider quota and failures', async () => {
  assert.equal((await handleAkshay(request(prompt), { ...options, fetchImpl: async () => new Response('', { status: 429 }) })).status, 429)
  assert.equal((await handleAkshay(request(prompt), { ...options, fetchImpl: async () => { throw Error() } })).status, 502)
})
