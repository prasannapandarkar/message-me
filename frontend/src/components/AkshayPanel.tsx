import { useEffect, useRef, useState } from 'react'
import type { User } from 'firebase/auth'

type Message = { role: 'user' | 'model'; text: string }

export default function AkshayPanel({ user, onBack }: { user: User; onBack: () => void }) {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [remaining, setRemaining] = useState<number | null>(null)
  const [creditError, setCreditError] = useState('')
  const [creditRefresh, setCreditRefresh] = useState(0)
  const pending = useRef(false)
  const scrollArea = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let month = new Date().toISOString().slice(0, 7)
    const timer = window.setInterval(() => {
      const current = new Date().toISOString().slice(0, 7)
      if (current !== month && !pending.current) {
        month = current
        setCreditRefresh(value => value + 1)
      }
    }, 60000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    let active = true
    setRemaining(null)
    setCreditError('')
    void (async () => {
      try {
        const token = await user.getIdToken()
        const response = await fetch('/api/akshay', { headers: { authorization: 'Bearer ' + token } })
        const result = await response.json()
        if (!response.ok || typeof result.remaining !== 'number') throw new Error(result.error || 'Could not load credits.')
        if (active) setRemaining(result.remaining)
      } catch (cause) {
        if (active) setCreditError(cause instanceof Error ? cause.message : 'Could not load credits.')
      }
    })()
    return () => { active = false }
  }, [user, creditRefresh])
  useEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight
  }, [messages, busy])

  async function ask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || pending.current || remaining === null || remaining < 4) return
    const next: Message[] = [...messages.slice(-8), { role: 'user', text }]
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/akshay', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify({ messages: next }),
      })
      const result = await response.json()
      if (typeof result.remaining === 'number') setRemaining(result.remaining)
      if (!response.ok || typeof result.text !== 'string') throw new Error(result.error || 'Akshay could not respond.')
      const reply: Message = { role: 'model', text: result.text }
      setMessages([...next, reply].slice(-10))
      setDraft('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reach Akshay. Try again.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <>
    <header className="conversation-header">
      <button className="back-button text-button" onClick={onBack}>Back</button>
      <span className="avatar akshay-avatar" aria-hidden="true">A</span>
      <div className="account-info"><strong>Akshay</strong><span>AI assistant</span></div>
      <button className="text-button" disabled={busy || !messages.length} onClick={() => { setMessages([]); setError(''); setDraft('') }}>New chat</button>
    </header>
    <p className="ai-privacy" role="status">{remaining === null ? (creditError ? 'Credits unavailable.' : 'Loading credits…') : `${remaining} / 20 credits remaining · 4 credits per message · resets monthly`}
      {creditError && <><span> {creditError} </span><button className="text-button" onClick={() => setCreditRefresh(value => value + 1)}>Retry</button></>}
    </p>
    <p className="ai-privacy">Prompts and recent Akshay replies are sent to Google Gemini. Private conversations are never included automatically. Free-tier content may be used to improve Google products. Avoid sensitive information.</p>
    <div className="message-scroll ai-messages" ref={scrollArea} aria-live="polite">
      {!messages.length && <div className="empty-state"><h2>Ask Akshay</h2><p>Ask a question, brainstorm ideas, or get help writing.</p></div>}
      {messages.map((message, index) => <div key={index} className={`message-row ${message.role === 'user' ? 'mine' : ''}`}>
        <div className="bubble"><p>{message.text}</p><time>{message.role === 'user' ? 'You' : 'Akshay'}</time></div>
      </div>)}
      {busy && <p className="muted small" role="status">Akshay is thinking…</p>}
    </div>
    {error && <p className="error-note ai-error" role="alert">{error}</p>}
    <form className="composer" onSubmit={ask}>
      <label className="sr-only" htmlFor="akshay-prompt">Ask Akshay</label>
      <input id="akshay-prompt" placeholder="Ask Akshay…" value={draft} maxLength={4000} onChange={event => setDraft(event.target.value)} disabled={busy} autoComplete="off" />
      <button className="primary-button" disabled={busy || !draft.trim() || remaining === null || remaining < 4}>{busy ? 'Sending…' : 'Send'}</button>
    </form>
  </>
}
