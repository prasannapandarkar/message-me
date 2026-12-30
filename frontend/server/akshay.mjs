import { createRemoteJWKSet, jwtVerify } from 'jose'
import { creditStore } from './akshay-credits.mjs'

const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'))
const requests = new Map()
const MAX_BODY = 240000

async function verifyFirebaseToken(token, projectId) {
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ['RS256'],
    audience: projectId,
    issuer: 'https://securetoken.google.com/' + projectId,
    requiredClaims: ['exp', 'iat', 'sub', 'auth_time'],
  })
  const now = Math.floor(Date.now() / 1000)
  if (!payload.sub || payload.sub.length > 128 || typeof payload.iat !== 'number' ||
      typeof payload.auth_time !== 'number' || payload.iat > now || payload.auth_time > now ||
      payload.email_verified !== true || payload.firebase?.sign_in_provider !== 'google.com') {
    throw new Error('Invalid identity')
  }
  return payload.sub
}

function json(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

async function readBody(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) throw new Error('Too large')
  const reader = request.body?.getReader()
  if (!reader) return ''
  const chunks = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) { await reader.cancel(); throw new Error('Too large') }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return new TextDecoder().decode(bytes)
}

// This limit is per running instance. Provider quotas remain necessary on serverless hosts.
function allowed(uid) {
  const now = Date.now()
  for (const [key, entry] of requests) if (now - entry.start >= 60000) requests.delete(key)
  const entry = requests.get(uid) ?? { start: now, count: 0 }
  if (entry.count >= 10 || requests.size >= 5000 && !requests.has(uid)) return false
  entry.count++
  requests.set(uid, entry)
  return true
}

export async function handleAkshay(request, options = {}) {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY
  const projectId = options.projectId ?? process.env.FIREBASE_PROJECT_ID ?? 'massage-me-664c8'
  if (request.method !== 'POST' && request.method !== 'GET') return json(405, { error: 'Use GET or POST for Akshay.' })
  if (request.method === 'POST' && !apiKey) return json(503, { error: 'Akshay is not configured yet. Set GEMINI_API_KEY on the server.' })
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return json(401, { error: 'Please sign in again.' })
  let uid
  try { uid = await (options.verifyToken ?? verifyFirebaseToken)(token, projectId) }
  catch { return json(401, { error: 'Please sign in again.' }) }
  const credits = (options.creditStore ?? creditStore)(projectId, uid, token)
  if (request.method === 'GET') {
    try { return json(200, { remaining: await credits.balance(), monthly: 20, cost: 4 }) }
    catch { return json(503, { error: 'Credit balance is temporarily unavailable.' }) }
  }
  let data
  try { data = JSON.parse(await readBody(request)) }
  catch { return json(400, { error: 'Invalid or oversized request.' }) }
  const messages = data?.messages
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 9 ||
      messages.some((m, i) => !m || m.role !== (i % 2 === 0 ? 'user' : 'model') ||
        typeof m.text !== 'string' || !m.text.trim() || m.text.length > 4000) ||
      messages.at(-1).role !== 'user') {
    return json(400, { error: 'Invalid conversation. Start a new assistant chat and try again.' })
  }
  if (!allowed(uid)) return json(429, { error: 'Too many requests. Please wait a minute.' })
  let remaining
  try {
    const result = await credits.spend()
    remaining = result.remaining
    if (!result.spent) return json(402, { error: 'No Akshay credits remaining this month.', remaining })
  } catch { return json(503, { error: 'Credit balance is temporarily unavailable. Please try again.' }) }
  try {
    const response = await (options.fetchImpl ?? fetch)(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'You are Akshay, a helpful AI assistant in Message Me. Give clear, concise answers. Be honest about uncertainty.' }] },
          contents: messages.map(m => ({ role: m.role, parts: [{ text: m.text }] })),
          generationConfig: { maxOutputTokens: 1024 },
        }),
        signal: AbortSignal.timeout(25000),
      },
    )
    if (response.status === 429) return json(429, { error: 'The AI quota is currently exhausted. Try again later.', remaining })
    if (!response.ok) return json(502, { error: 'The AI provider could not respond. Check the server key and model access.', remaining })
    const result = await response.json()
    const text = result.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text ?? '').join('').trim()
    if (!text) return json(422, { error: 'The AI could not answer this prompt. Try a different question.', remaining })
    return json(200, { text: text.slice(0, 4000), remaining })
  } catch {
    return json(502, { error: 'The AI service is unavailable. Please try again.', remaining })
  }
}
