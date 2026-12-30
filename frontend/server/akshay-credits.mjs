const MONTHLY_CREDITS = 20
const MESSAGE_COST = 4

function period() {
  const now = new Date()
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }
}

// Firestore REST uses the user's Firebase ID token and the deployed rules.
// Conditional writes prevent two server instances from spending the same credits.
export function creditStore(projectId, uid, token, fetcher = fetch) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/akshayCredits/${encodeURIComponent(uid)}`
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }

  async function read() {
    const response = await fetcher(url, { headers, signal: AbortSignal.timeout(10000) })
    if (response.status === 404) return null
    if (!response.ok) throw new Error('Credit balance unavailable')
    const document = await response.json()
    const fields = document.fields ?? {}
    const value = { year: Number(fields.year?.integerValue), month: Number(fields.month?.integerValue), remaining: Number(fields.remaining?.integerValue) }
    if (!document.updateTime || !Number.isInteger(value.year) || !Number.isInteger(value.month) ||
        !Number.isInteger(value.remaining) || value.remaining < 0 || value.remaining > MONTHLY_CREDITS || value.remaining % MESSAGE_COST !== 0) {
      throw new Error('Invalid credit balance')
    }
    return { ...value, updateTime: document.updateTime }
  }

  return {
    async balance() {
      const current = await read()
      const now = period()
      return current && current.year === now.year && current.month === now.month ? current.remaining : MONTHLY_CREDITS
    },
    async spend() {
      for (let attempt = 0; attempt < 5; attempt++) {
        const current = await read()
        const now = period()
        const remaining = current && current.year === now.year && current.month === now.month ? current.remaining : MONTHLY_CREDITS
        if (remaining < MESSAGE_COST) return { remaining, spent: false }
        const condition = current ? `currentDocument.updateTime=${encodeURIComponent(current.updateTime)}` : 'currentDocument.exists=false'
        const fields = Object.fromEntries(Object.entries({ ...now, remaining: remaining - MESSAGE_COST })
          .map(([key, value]) => [key, { integerValue: String(value) }]))
        const response = await fetcher(`${url}?${condition}`, {
          method: 'PATCH', headers, body: JSON.stringify({ fields }), signal: AbortSignal.timeout(10000),
        })
        if (response.ok) return { remaining: remaining - MESSAGE_COST, spent: true }
        if (response.status !== 409 && response.status !== 412) throw new Error('Credit update unavailable')
      }
      throw new Error('Credit update busy')
    },
  }
}
