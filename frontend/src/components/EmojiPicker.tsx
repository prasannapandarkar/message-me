import { useEffect, useRef, useState } from 'react'

const categories = [
  { name: 'Smileys', icon: '😀', emojis: '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😜 🤪 😝 🥲 😏 😒 🙄 😬 😔 😢 😭 😳 🥺 😴 🤔 😱 😡 🤯 🤗 🤭 🤫 🫠' },
  { name: 'People', icon: '👋', emojis: '👋 👍 👎 👌 ✌️ 🤞 🤟 🤘 👏 🙌 🙏 💪 🤝 🫶 👀 ❤️ 🧡 💛 💚 💙 💜 💕 💯' },
  { name: 'Animals', icon: '🐶', emojis: '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦋 🐝 🐢 🐬 🐳 🐠 🌸 🌻 🌹 🌿' },
  { name: 'Food', icon: '🍕', emojis: '🍎 🍊 🍋 🍌 🍉 🍇 🍓 🥭 🍍 🥑 🌽 🥕 🍞 🧀 🍳 🍔 🍟 🍕 🌮 🍜 🍚 🍣 🍛 🍰 🍫 🍦 ☕ 🧋' },
  { name: 'Activities', icon: '⚽', emojis: '⚽ 🏀 🏏 🏐 🎾 🏸 🏓 🏆 🥇 🎯 🎮 🎲 🎨 🎭 🎵 🎶 🎤 🎸 🎬 🎉 🎊 🎁' },
  { name: 'Travel', icon: '🚗', emojis: '🚗 🚕 🚌 🚆 🚲 🏍️ ✈️ 🚀 🚢 🗺️ 🏠 🏢 🏔️ 🏖️ 🌍 🌞 🌙 ⭐ 🌈 ☀️ ☁️' },
  { name: 'Symbols', icon: '✨', emojis: '✨ 🔥 💥 💧 ✅ ❌ ❓ ❗ 💡 📌 🔒 🔑 📱 💻 💬 💭 ♻️ ⚠️ ❤️‍🔥 💔 💞 💫' },
]

export default function EmojiPicker({ disabled, onPick }: { disabled: boolean; onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState(0)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return <div className="emoji-picker-wrap" ref={container}>
    <button ref={trigger} type="button" className="emoji-trigger" aria-label="Choose emoji" title="Choose emoji"
      aria-expanded={open} disabled={disabled} onClick={() => setOpen(value => !value)}>
      <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" /><path d="M8 14a4.5 4.5 0 0 0 8 0" /><path d="M9 9h.01M15 9h.01" strokeWidth="3" />
      </svg>
    </button>
    {open && <section className="emoji-picker-panel" aria-label="Emoji picker">
      <div className="emoji-categories" role="group" aria-label="Emoji categories">
        {categories.map((item, index) => <button key={item.name} type="button" title={item.name}
          aria-label={item.name} aria-pressed={category === index} onClick={() => setCategory(index)}>{item.icon}</button>)}
      </div>
      <div className="emoji-category-name">{categories[category].name}</div>
      <div className="emoji-grid">
        {categories[category].emojis.split(' ').map(emoji => <button key={emoji} type="button"
          aria-label={`Insert ${emoji}`} onClick={() => onPick(emoji)}>{emoji}</button>)}
      </div>
    </section>}
  </div>
}
