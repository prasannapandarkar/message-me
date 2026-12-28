import { useEffect, useState } from 'react'
import { loadImage } from '../services/chat'
import type { ImageKey } from '../services/attachment'

export default function ImageMessage({ chatId, messageId, image, onLoad }: {
  chatId: string; messageId: string; image: ImageKey; onLoad: () => void
}) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let created = ''
    setFailed(false)
    loadImage(chatId, messageId, image).then((blob) => {
      if (!active) return
      created = URL.createObjectURL(blob)
      setUrl(created)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false; if (created) URL.revokeObjectURL(created) }
  }, [chatId, messageId, image.key, image.iv])
  if (failed) return <p>Image unavailable.</p>
  if (!url) return <p>Loading image…</p>
  return <a href={url} download={`message-me-${messageId}.jpg`} title="Download image">
    <img className="message-image" src={url} alt="Shared photo" onLoad={onLoad} />
  </a>
}
