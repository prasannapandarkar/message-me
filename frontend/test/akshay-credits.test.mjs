import test from 'node:test'
import assert from 'node:assert/strict'
import { creditStore } from '../server/akshay-credits.mjs'

test('monthly credits are shared, deducted in fours, and reset for a new month', async () => {
  let document = null
  let version = 0
  const fetcher = async (url, init) => {
    if (init.method !== 'PATCH') return document ? Response.json(document) : new Response('', { status: 404 })
    const condition = new URL(url).searchParams
    if (document ? condition.get('currentDocument.updateTime') !== document.updateTime : condition.get('currentDocument.exists') !== 'false') {
      return new Response('', { status: 412 })
    }
    document = { ...JSON.parse(init.body), updateTime: String(++version) }
    return Response.json(document)
  }
  const first = creditStore('project', 'user', 'token', fetcher)
  const second = creditStore('project', 'user', 'token', fetcher)
  assert.equal(await first.balance(), 20)
  const results = await Promise.all([first.spend(), second.spend()])
  assert.ok(results.every(result => result.spent))
  assert.equal(await second.balance(), 12)
  for (let i = 0; i < 3; i++) assert.equal((await first.spend()).spent, true)
  assert.deepEqual(await second.spend(), { remaining: 0, spent: false })
  document.fields.year.integerValue = '2000'
  assert.equal(await first.balance(), 20)
  assert.deepEqual(await second.spend(), { remaining: 16, spent: true })
})
