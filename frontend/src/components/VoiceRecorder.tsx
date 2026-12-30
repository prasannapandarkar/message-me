import { useEffect, useRef, useState } from 'react'

export default function VoiceRecorder({ disabled, onSend }: { disabled: boolean; onSend: (file: File) => Promise<boolean> }) {
  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const mounted = useRef(true)
  const discarded = useRef(false)
  const [recording, setRecording] = useState(false)
  const [starting, setStarting] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(timer.current)
      if (recorder.current?.state === 'recording') recorder.current.stop()
      stream.current?.getTracks().forEach(track => track.stop())
    }
  }, [])
  useEffect(() => {
    if (!file) { setPreview(''); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  async function start() {
    setError('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording requires a supported browser on HTTPS or localhost.'); return
    }
    setStarting(true)
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) { media.getTracks().forEach(track => track.stop()); return }
      stream.current = media
      discarded.current = false
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(type => MediaRecorder.isTypeSupported(type))
      const instance = new MediaRecorder(media, mimeType ? { mimeType } : undefined)
      recorder.current = instance
      const chunks: Blob[] = []
      instance.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      instance.onstop = () => {
        window.clearTimeout(timer.current)
        media.getTracks().forEach(track => track.stop())
        if (!mounted.current) return
        setRecording(false)
        if (discarded.current) return
        const type = instance.mimeType || chunks[0]?.type || 'audio/webm'
        const extension = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
        if (chunks.length) setFile(new File(chunks, `voice-${Date.now()}.${extension}`, { type }))
      }
      instance.onerror = () => { media.getTracks().forEach(track => track.stop()); if (mounted.current) setError('Recording failed. Please try again.') }
      instance.start()
      setRecording(true)
      timer.current = window.setTimeout(() => { if (instance.state === 'recording') instance.stop() }, 120000)
    } catch {
      stream.current?.getTracks().forEach(track => track.stop())
      if (mounted.current) setError('Microphone unavailable or permission denied.')
    } finally { if (mounted.current) setStarting(false) }
  }

  return <div className="voice-recorder">
    {recording ? <>
      <button type="button" className="voice-button photo-button" onClick={() => { if (recorder.current?.state === 'recording') recorder.current.stop() }}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" /></svg> Stop
      </button>
      <button type="button" className="voice-button photo-button" onClick={() => {
        discarded.current = true
        if (recorder.current?.state === 'recording') recorder.current.stop()
      }}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M5 7h14M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5" /></svg> Discard
      </button>
    </>
      : file ? <>
        {preview && <audio controls src={preview} />}
        <button type="button" className="text-button" disabled={disabled} onClick={() => setFile(null)}>Discard</button>
        <button type="button" className="primary-button" disabled={disabled} onClick={async () => { if (await onSend(file) && mounted.current) setFile(null) }}>Send voice</button>
      </> : <button type="button" className="voice-button photo-button" disabled={disabled || starting} onClick={start}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-4 0h8" />
        </svg>
        {starting ? 'Opening mic…' : 'Voice'}
      </button>}
    {error && <span role="alert" className="error-note">{error}</span>}
  </div>
}
