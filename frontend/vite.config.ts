import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { handleAkshay } from './server/akshay.mjs'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), tailwindcss(), {
      name: 'akshay-local-api',
      configureServer(server) {
        server.middlewares.use('/api/akshay', async (req, res) => {
          try {
            const chunks: Buffer[] = []
            let size = 0
            for await (const chunk of req) {
              const bytes = Buffer.from(chunk)
              size += bytes.length
              if (size > 240000) {
                res.writeHead(413, { 'content-type': 'application/json' })
                res.end(JSON.stringify({ error: 'Request too large.' }))
                return
              }
              chunks.push(bytes)
            }
            const headers = new Headers()
            if (req.headers.authorization) headers.set('authorization', req.headers.authorization)
            const method = req.method ?? 'GET'
            const request = new Request('http://localhost/api/akshay', {
              method, headers,
              ...(method !== 'GET' && method !== 'HEAD' ? { body: Buffer.concat(chunks) } : {}),
            })
            const response = await handleAkshay(request, {
              apiKey: process.env.GEMINI_API_KEY || env.GEMINI_API_KEY,
              projectId: process.env.FIREBASE_PROJECT_ID || env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID,
            })
            res.writeHead(response.status, Object.fromEntries(response.headers))
            res.end(await response.text())
          } catch {
            res.writeHead(500, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'Local assistant service failed.' }))
          }
        })
      },
    }],
  }
})
