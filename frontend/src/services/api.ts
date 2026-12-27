const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8081'

export type HealthResponse = { status: string; service: string }
export type VerifiedIdentity = { uid: string; phoneNumberVerified: boolean }

export async function apiHealth(): Promise<HealthResponse> {
  const response = await fetch(`${apiBaseUrl}/api/health`, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`Health request failed (${response.status})`)
  return response.json() as Promise<HealthResponse>
}

export async function verifyFirebaseToken(idToken: string): Promise<VerifiedIdentity> {
  const response = await fetch(`${apiBaseUrl}/api/auth/verify-token`, {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${idToken}` },
  })
  if (!response.ok) throw new Error(`Token verification failed (${response.status})`)
  return response.json() as Promise<VerifiedIdentity>
}
