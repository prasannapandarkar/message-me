import { useEffect, useRef, useState } from 'react'
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth'
import { firebaseAuth } from './services/firebase'
import { listDevices, publicDevice, registerDevice, revokeDevice, verifyDevice, type DeviceInfo } from './services/devices'
import type { PublicDevice } from './services/sealed'
import {
  comparePositions, markChatDelivered, markChatRead, watchPeerReceipts, watchUnread, type PeerReceipts, type Unread,
} from './services/unread'
import { clearTyping, setTyping, watchTyping } from './services/typing'
import { clearChat, deleteMessage, isCleared, showChat, watchChatClear, type ChatClear } from './services/remove'
import { MAX_ATTACHMENT_BYTES } from './services/attachment'
import ImageMessage from './components/ImageMessage'
import FileMessage from './components/FileMessage'
import TopBar from './components/TopBar'
import Modal from './components/Modal'
import AkshayPanel from './components/AkshayPanel'
import {
  findByEmail, openChat, registerProfile, saveProfile, sendMessage, watchChats, watchMessages, watchProfile,
  type Chat, type ChatMessage, type Profile,
} from './services/chat'

function errorText(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'permission-denied') {
    return 'Firestore denied access. Check that the chat security rules are deployed to this Firebase project.'
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?'
  return <span className={`avatar ${large ? 'avatar-large' : ''}`} aria-hidden="true">{initials}</span>
}

function formatTime(value: ChatMessage['createdAt']): string {
  return value ? value.toDate().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Sending…'
}

export default function App() {
  const [authReady, setAuthReady] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileError, setProfileError] = useState('')
  const [profiles, setProfiles] = useState<Record<string, Profile>>({})
  const [chats, setChats] = useState<Chat[]>([])
  const [chatsLoading, setChatsLoading] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [email, setEmail] = useState('')
  const [found, setFound] = useState<Profile | null>(null)
  const [searched, setSearched] = useState(false)
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [mobileChat, setMobileChat] = useState(false)
  const [localPublic, setLocalPublic] = useState<PublicDevice | null>(null)
  const [securityOpen, setSecurityOpen] = useState(false)
  const [chatMenuOpen, setChatMenuOpen] = useState(false)
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [deviceRevision, setDeviceRevision] = useState(0)
  const [trustRevision, setTrustRevision] = useState(0)
  const [unread, setUnread] = useState<Record<string, Unread>>({})
  const [foreground, setForeground] = useState(() => document.visibilityState === 'visible' && document.hasFocus())
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  const [dialog, setDialog] = useState<'profile' | 'about' | null>(null)
  const [editName, setEditName] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [peerReceipts, setPeerReceipts] = useState<PeerReceipts>({ read: null, delivered: null })
  const [peerTyping, setPeerTyping] = useState(false)
  const [clears, setClears] = useState<Record<string, ChatClear | null>>({})
  const scrollArea = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const marked = useRef(new Map<string, string>())
  const delivered = useRef(new Map<string, string>())
  const typing = useRef<{ chatId: string; uid: string; lastSent: number; timer: number } | null>(null)
  const chatIds = chats.map((chat) => chat.id).sort().join('|')
  const peerIds = [...new Set(chats.flatMap((chat) => chat.participants).filter((id) => id !== profile?.uid))].sort().join('|')
  const selectedChat = chats.find((chat) => chat.id === selected)
  const otherId = selectedChat?.participants.find((id) => id !== profile?.uid)
  const other = otherId ? profiles[otherId] : undefined
  const listedChats = chats.filter((chat) => !(clears[chat.id]?.hidden && isCleared(chat.lastMessageAt, clears[chat.id])))
  // Wait for the clear marker so cleared messages never flash on screen.
  const visibleMessages = selected && clears[selected] !== undefined
    ? messages.filter((message) => !isCleared(message.createdAt, clears[selected])) : []
  const clearKey = Object.entries(clears).map(([id, clear]) => `${id}:${clear?.clearedAt.toMillis() ?? 0}`).sort().join('|')

  useEffect(() => onAuthStateChanged(firebaseAuth, (next) => {
    setUser(next)
    setAuthReady(true)
    setProfile(null)
    setProfileError('')
    setProfiles({})
    setChats([])
    setChatsLoading(true)
    setSelected(null)
    setAssistantOpen(false)
    setMessages([])
    setFound(null)
    setSearched(false)
    setDraft('')
    setNotice('')
    setMobileChat(false)
    setLocalPublic(null)
    setDevices([])
    setSecurityOpen(false)
    setUnread({})
    setClears({})
    setDialog(null)
    setDialogError('')
    marked.current.clear()
    delivered.current.clear()
  }), [])

  function stopTyping() {
    const current = typing.current
    if (!current) return
    window.clearTimeout(current.timer)
    clearTyping(current.chatId, current.uid)
    typing.current = null
  }

  function updateTyping(value: string) {
    if (!value.trim() || !selected || !profile) { stopTyping(); return }
    const now = Date.now()
    let current = typing.current
    if (current && (current.chatId !== selected || current.uid !== profile.uid)) { stopTyping(); current = null }
    if (!current || now - current.lastSent >= 2500) setTyping(selected, profile.uid)
    if (current) window.clearTimeout(current.timer)
    typing.current = {
      chatId: selected, uid: profile.uid,
      lastSent: !current || now - current.lastSent >= 2500 ? now : current.lastSent,
      timer: window.setTimeout(stopTyping, 1800),
    }
  }

  useEffect(() => {
    if (!foreground) stopTyping()
    return () => stopTyping()
  }, [selected, profile?.uid, foreground])

  useEffect(() => {
    setPeerReceipts({ read: null, delivered: null })
    setPeerTyping(false)
    if (!selected || !otherId) return
    const stopReceipts = watchPeerReceipts(selected, otherId, setPeerReceipts, (error) => setNotice(errorText(error)))
    const stopPeerTyping = watchTyping(selected, otherId, setPeerTyping)
    return () => { stopReceipts(); stopPeerTyping() }
  }, [selected, otherId])

  useEffect(() => {
    if (!profile) return
    for (const [chatId, value] of Object.entries(unread)) {
      if (!value.incoming) continue
      const key = `${profile.uid}:${chatId}`
      const position = `${value.incoming.at.seconds}:${value.incoming.at.nanoseconds}:${value.incoming.id}`
      if (delivered.current.get(key) === position) continue
      delivered.current.set(key, position)
      void markChatDelivered(chatId, profile.uid, value.incoming).catch(() => { delivered.current.delete(key) })
    }
  }, [profile, unread])

  useEffect(() => {
    const update = () => {
      setForeground(document.visibilityState === 'visible' && document.hasFocus())
      setNarrow(window.matchMedia('(max-width: 700px)').matches)
    }
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    window.addEventListener('resize', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      window.removeEventListener('resize', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  useEffect(() => {
    if (!profile || !chatIds) return
    const stops = chatIds.split('|').map((id) => watchChatClear(profile.uid, id, (value) => {
      setClears((current) => ({ ...current, [id]: value }))
    }, (error) => {
      setClears((current) => ({ ...current, [id]: null }))
      setNotice(errorText(error))
    }))
    return () => stops.forEach((stop) => stop())
  }, [profile, chatIds])

  useEffect(() => {
    if (!profile || !chatIds) { setUnread({}); return }
    const ids = chatIds.split('|')
    setUnread((current) => Object.fromEntries(Object.entries(current).filter(([id]) => ids.includes(id))))
    const stops = ids.map((id) => watchUnread(id, profile.uid, clears[id]?.clearedAt ?? null, (value) => {
      setUnread((current) => ({ ...current, [id]: value }))
    }, (error) => setNotice(`Could not load unread counts. ${errorText(error)}`)))
    return () => stops.forEach((stop) => stop())
  }, [profile, chatIds, clearKey])

  useEffect(() => {
    if (!selected || assistantOpen || !profile || !foreground || (narrow && !mobileChat)) return
    const latest = unread[selected]?.latest
    if (!latest || !messages.some((message) => message.id === latest.id && message.createdAt && message.security !== 'unavailable')) return
    const key = `${profile.uid}:${selected}`
    const position = `${latest.at.seconds}:${latest.at.nanoseconds}:${latest.id}`
    if (marked.current.get(key) === position) return
    marked.current.set(key, position)
    void markChatRead(selected, profile.uid, latest).catch((error: unknown) => {
      marked.current.delete(key)
      setNotice(`Could not mark messages as read. ${errorText(error)}`)
    })
  }, [selected, assistantOpen, profile, foreground, narrow, mobileChat, unread, messages])

  useEffect(() => {
    if (!user || !user.providerData.some((provider) => provider.providerId === 'google.com')) return
    let active = true
    registerProfile(user).then((value) => {
      if (active) { setProfile(value); setProfileError('') }
    }).catch((error: unknown) => {
      if (active) {
        // Keep the authenticated identity available so existing chats can load
        // even when the profile document request temporarily fails offline.
        setProfile({
          uid: user.uid,
          email: (user.email ?? '').toLowerCase(),
          displayName: user.displayName?.trim() || user.email?.split('@')[0] || 'User',
        })
        setProfileError(`Could not register your profile. ${errorText(error)}`)
      }
    })
    return () => { active = false }
  }, [user])

  useEffect(() => {
    if (!profile) { setChatsLoading(false); return }
    setChatsLoading(true)
    return watchChats(profile.uid, (value) => {
      setChats(value)
      setChatsLoading(false)
    }, (error) => {
      setChatsLoading(false)
      setNotice(`Could not load chats. ${errorText(error)}`)
    })
  }, [profile])

  // Retry profile/device registration automatically when the browser reconnects.
  useEffect(() => {
    if (!user || !profileError) return
    const reconnect = () => {
      if (!navigator.onLine) return
      registerProfile(user).then((value) => {
        setProfile(value)
        setProfileError('')
      }).catch((error: unknown) => {
        setProfileError(`Could not register your profile. ${errorText(error)}`)
      })
    }
    window.addEventListener('online', reconnect)
    return () => window.removeEventListener('online', reconnect)
  }, [user, profileError])

  useEffect(() => {
    if (!profile) return
    let active = true
    registerDevice(profile.uid).then((device) => {
      if (active) setLocalPublic(publicDevice(device))
    }).catch((error: unknown) => {
      if (active) setNotice(`Encryption setup failed. ${errorText(error)}`)
    })
    return () => { active = false }
  }, [profile])

  useEffect(() => {
    setDevices([])
    if (!localPublic || !profile || !otherId) return
    let active = true
    Promise.all([listDevices(profile.uid, localPublic), listDevices(otherId, localPublic)]).then((lists) => {
      if (active) {
        const next = lists.flat()
        setDevices(next)
        setTrustRevision((value) => value + 1)
        if (next.some((device) => !device.trusted) || lists.some((list) => list.length === 0)) setSecurityOpen(true)
      }
    }).catch((error: unknown) => { if (active) { setNotice(errorText(error)); setSecurityOpen(true) } })
    return () => { active = false }
  }, [localPublic, profile, otherId, deviceRevision])

  useEffect(() => {
    if (!peerIds) return
    const stops = peerIds.split('|').map((id) => watchProfile(id, (value) => {
      setProfiles((current) => ({ ...current, [value.uid]: value }))
    }, (error) => setNotice(errorText(error))))
    return () => stops.forEach((stop) => stop())
  }, [peerIds])

  useEffect(() => {
    setMessages([])
    nearBottom.current = true
    if (!selected || !localPublic) return
    return watchMessages(selected, localPublic.uid, setMessages, (error) => setNotice(`Could not load messages. ${errorText(error)}`))
  }, [selected, localPublic, trustRevision])

  useEffect(() => {
    if (nearBottom.current && scrollArea.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight
  }, [messages, clears])

  async function googleLogin() {
    setBusy(true)
    setNotice('')
    try { await signInWithPopup(firebaseAuth, new GoogleAuthProvider()) }
    catch (error) { setNotice(`Google sign-in failed. ${errorText(error)}`) }
    finally { setBusy(false) }
  }

  async function logout() {
    try { await signOut(firebaseAuth) }
    catch (error) { setNotice(errorText(error)) }
  }

  function editProfile() {
    if (!profile) return
    setEditName(profile.displayName)
    setDialogError('')
    setDialog('profile')
  }

  async function submitProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile) return
    setSavingProfile(true)
    setDialogError('')
    try {
      setProfile(await saveProfile(profile, editName))
      setDialog(null)
    } catch (error) { setDialogError(errorText(error)) }
    finally { setSavingProfile(false) }
  }

  async function retryProfile() {
    if (!user) return
    setProfileError('')
    setBusy(true)
    try { setProfile(await registerProfile(user, true)) }
    catch (error) {
      setProfile({
        uid: user.uid,
        email: (user.email ?? '').toLowerCase(),
        displayName: user.displayName?.trim() || user.email?.split('@')[0] || 'User',
      })
      setProfileError(`Could not register your profile. ${errorText(error)}`)
    }
    finally { setBusy(false) }
  }

  async function search(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setNotice('')
    setFound(null)
    setSearched(false)
    try {
      const result = await findByEmail(email)
      if (result?.uid === user?.uid) setNotice('That is your own email address.')
      else { setFound(result); setSearched(true) }
    } catch (error) { setNotice(errorText(error)) }
    finally { setBusy(false) }
  }

  async function startChat(other: Profile) {
    if (!user) return
    setBusy(true)
    setNotice('')
    try {
      const currentProfile = profile ?? await registerProfile(user)
      setProfile(currentProfile)
      setProfileError('')
      const id = await openChat(currentProfile.uid, other.uid)
      setProfiles((current) => ({ ...current, [other.uid]: other }))
      if (clears[id]?.hidden) await showChat(currentProfile.uid, id)
      selectChat(id)
      setFound(null)
      setSearched(false)
      setEmail('')
    } catch (error) { setNotice(`Could not open chat. ${errorText(error)}`) }
    finally { setBusy(false) }
  }

  function selectChat(id: string) {
    setAssistantOpen(false)
    stopTyping()
    setSelected(id)
    setDraft('')
    setMobileChat(true)
    setNotice('')
    setSecurityOpen(false)
  }

  function openAssistant() {
    stopTyping()
    setAssistantOpen(true)
    setMobileChat(true)
    setSecurityOpen(false)
    setNotice('')
  }

  async function submitMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || !selectedChat || !profile || !localPublic || !draft.trim() || sending) return
    const text = draft.trim()
    const chatId = selected
    stopTyping()
    setSending(true)
    setNotice('')
    try {
      await sendMessage(chatId, profile.uid, selectedChat.participants, text)
      setDraft((current) => current.trim() === text ? '' : current)
      nearBottom.current = true
    } catch (error) { setNotice(`Message could not be sent. ${errorText(error)}`); setSecurityOpen(true); setDeviceRevision((value) => value + 1) }
    finally { setSending(false) }
  }

  async function submitImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !selected || !selectedChat || !profile || !localPublic || sending) return
    const chatId = selected
    const participants = selectedChat.participants
    stopTyping()
    setSending(true)
    setNotice('')
    try {
      if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('Choose a file smaller than 100 MB.')
      await sendMessage(chatId, profile.uid, participants, { data: new Uint8Array(await file.arrayBuffer()), file })
      nearBottom.current = true
    } catch (error) { setNotice(`Attachment could not be sent. ${errorText(error)}`) }
    finally { setSending(false) }
  }

  function messageStatus(message: ChatMessage): string {
    if (!message.createdAt) return 'Sending'
    const position = { at: message.createdAt, id: message.id }
    if (peerReceipts.read && comparePositions(peerReceipts.read, position) >= 0) return 'Read'
    if (peerReceipts.delivered && comparePositions(peerReceipts.delivered, position) >= 0) return 'Delivered'
    return 'Sent'
  }

  async function removeMessage(message: ChatMessage) {
    if (!selected || message.senderId !== profile?.uid) return
    if (!window.confirm('Delete this message for both of you? This cannot be undone.')) return
    try { await deleteMessage(selected, message.id) }
    catch (error) { setNotice(`Could not delete the message. ${errorText(error)}`) }
  }

  async function removeChat(hide: boolean) {
    if (!selected || !profile) return
    const chatId = selected
    const question = hide
      ? 'Delete this chat from your list? The other person keeps their copy.'
      : 'Clear all messages for you? The other person keeps their copy.'
    if (!window.confirm(question)) return
    try {
      await clearChat(profile.uid, chatId, hide)
      if (hide) {
        stopTyping()
        setSelected(null)
        setMobileChat(false)
      }
    } catch (error) { setNotice(`Could not ${hide ? 'delete' : 'clear'} the chat. ${errorText(error)}`) }
  }

  function confirmDevice(device: DeviceInfo) {
    if (!localPublic) return
    if (!window.confirm('Have you compared this entire safety code with the device owner over a trusted channel?')) return
    verifyDevice(device, localPublic.uid)
    setDevices((current) => current.map((item) => item.uid === device.uid && item.id === device.id
      ? { ...item, verified: true, trusted: true } : item))
    setTrustRevision((value) => value + 1)
    if (devices.every((item) => item.trusted || (item.uid === device.uid && item.id === device.id))) setSecurityOpen(false)
    setDeviceRevision((value) => value + 1)
  }

  function confirmAllDevices() {
    if (!localPublic) return
    const pending = devices.filter((device) => !device.verified)
    if (!window.confirm(`Verify ${pending.length} device(s)? Only continue if you know all of them belong to you or your contact.`)) return
    pending.forEach((device) => verifyDevice(device, localPublic.uid))
    setDevices((current) => current.map((device) => ({ ...device, verified: true, trusted: true })))
    setSecurityOpen(false)
    setTrustRevision((value) => value + 1)
    setDeviceRevision((value) => value + 1)
  }

  async function removeDevice(device: DeviceInfo) {
    if (!profile || device.uid !== profile.uid || device.id === localPublic?.id) return
    if (!window.confirm('Revoke this device? It will stop receiving new messages.')) return
    try { await revokeDevice(profile.uid, device.id); setDeviceRevision((value) => value + 1) }
    catch (error) { setNotice(errorText(error)) }
  }

  if (!authReady) return <div className="app-shell"><TopBar /><main className="login-page"><p>Loading Message Me…</p></main></div>
  if (!user || !user.providerData.some((provider) => provider.providerId === 'google.com')) {
    return <div className="app-shell"><TopBar /><main className="login-page">
      <div className="login-card">
        <div className="brand-mark" aria-hidden="true">M</div>
        <p className="eyebrow">Message Me</p>
        <h1>Chat with your people.</h1>
        <p className="muted">Sign in with Google to start a private conversation using email.</p>
        <button className="primary-button" disabled={busy} onClick={googleLogin}>Continue with Google</button>
        {notice && <p className="error-note" role="alert">{notice}</p>}
      </div>
    </main></div>
  }

  return <div className="app-shell">
    <TopBar name={profile?.displayName ?? user.displayName ?? 'Your account'}
      onEdit={profile ? editProfile : undefined} onSignOut={logout} onAbout={() => setDialog('about')}
      onSecurity={selected && !assistantOpen ? () => { setMobileChat(true); setSecurityOpen(true) } : undefined} />
    <main className={`workspace ${mobileChat && (selected || assistantOpen) ? 'show-chat' : ''}`}>
    <aside className="sidebar">
      <header className="sidebar-header">
        <div className="account">
          <Avatar name={profile?.displayName ?? user.displayName ?? 'You'} />
          <div className="account-info"><strong>{profile?.displayName ?? user.displayName ?? 'You'}</strong><span>{user.email}</span></div>
        </div>
      </header>
      <div className="assistant-shortcut">
        <button className={`chat-item ${assistantOpen ? 'selected' : ''}`} onClick={openAssistant}>
          <span className="avatar akshay-avatar" aria-hidden="true">A</span>
          <span className="chat-item-text"><strong>Akshay</strong><span>AI assistant</span></span>
        </button>
      </div>
      <section className="search-section">
        <h2>New conversation</h2>
        <form className="search-form" onSubmit={search}>
          <label className="sr-only" htmlFor="email">Email address</label>
          <input id="email" type="email" placeholder="Enter their email" value={email} onChange={(event) => { setEmail(event.target.value); setFound(null); setSearched(false) }} required />
          <button className="primary-button" disabled={busy}>Find</button>
        </form>
        {profileError && <div className="error-note profile-error" role="alert">
          <p>{profileError}</p>
          <button type="button" className="text-button" disabled={busy} onClick={retryProfile}>Retry profile setup</button>
        </div>}
        {notice && !selected && <p className="error-note profile-error" role="alert">{notice}</p>}
        {found && <div className="search-result"><Avatar name={found.displayName} /><div className="account-info"><strong>{found.displayName}</strong><span>{found.email}</span></div><button className="text-button" disabled={busy} onClick={() => startChat(found)}>Chat</button></div>}
        {searched && !found && <p className="muted small">No account found. They need to sign in to Message Me first.</p>}
      </section>
      <section className="conversation-section">
        {notice && selected && <div className="error-note sidebar-notice" role="alert">{notice}</div>}
        <h2>Conversations <span className="count">{listedChats.length}</span></h2>
        {chatsLoading
          ? <p className="muted small" role="status">Loading conversations…</p>
          : listedChats.length === 0 && <p className="muted small">Your conversations will appear here.</p>}
        <div className="chat-list">{listedChats.map((chat) => {
          const peerId = chat.participants.find((id) => id !== profile?.uid)
          const peer = peerId ? profiles[peerId] : undefined
          const name = peer?.displayName ?? peer?.email ?? 'Conversation'
          return <button key={chat.id} className={`chat-item ${selected === chat.id && !assistantOpen ? 'selected' : ''}`} onClick={() => selectChat(chat.id)}>
            <Avatar name={name} />
            <span className="chat-item-text">
              <span className="chat-title">
                {!!unread[chat.id]?.count && <span className="unread-badge" aria-label={`${unread[chat.id].count} unread messages`}>
                  {unread[chat.id].count >= 100 ? '99+' : unread[chat.id].count}
                </span>}
                <strong>{name}</strong>
              </span>
              <span>{chat.lastMessage && !isCleared(chat.lastMessageAt, clears[chat.id]) ? (chat.lastMessage.text ? 'Earlier unencrypted message' : 'Encrypted message') : 'Start the conversation'}</span>
            </span>
          </button>
        })}</div>
      </section>
      <footer className="sidebar-footer">
        <span className="developer-mark" aria-hidden="true">P</span>
        <span className="developer-copy"><span>Designed &amp; developed by</span><strong>Prasanna Pandarkar</strong></span>
        <button type="button" className="developer-about" onClick={() => setDialog('about')} aria-label="About Message Me">About</button>
      </footer>
    </aside>
    <section className="conversation">
      {notice && selected && !assistantOpen && <div className="error-note banner" role="alert">{notice}<button className="text-button" onClick={() => setNotice('')}>Dismiss</button></div>}
      <div className="akshay-panel" hidden={!assistantOpen}>
        <AkshayPanel key={user.uid} user={user} onBack={() => { setAssistantOpen(false); setMobileChat(false) }} />
      </div>
      {!assistantOpen && (selected ? <>
        <header className="conversation-header">
          <button className="back-button text-button" onClick={() => setMobileChat(false)}>Back</button>
          <Avatar name={other?.displayName ?? 'Chat'} />
          <div className="account-info"><strong>{other?.displayName ?? 'Conversation'}</strong><span>{other?.email ?? 'Private chat'}</span></div>
          <div className="chat-actions-menu">
            <button
              type="button"
              className="chat-menu-trigger"
              aria-label="Chat options"
              aria-haspopup="menu"
              aria-expanded={chatMenuOpen}
              title="Chat options"
              onClick={() => setChatMenuOpen((value) => !value)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7" fill="currentColor" /><circle cx="12" cy="12" r="1.7" fill="currentColor" /><circle cx="19" cy="12" r="1.7" fill="currentColor" /></svg>
            </button>
            {chatMenuOpen && <>
              <button className="chat-menu-backdrop" aria-label="Close chat options" onClick={() => setChatMenuOpen(false)} />
              <div className="chat-menu-dropdown" role="menu">
                <button role="menuitem" onClick={() => { setSecurityOpen((value) => !value); setChatMenuOpen(false) }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
                  <span>{securityOpen ? 'Hide security details' : 'Security details'}</span>
                </button>
                <div className="chat-menu-divider" />
                <button role="menuitem" onClick={() => { setChatMenuOpen(false); removeChat(false) }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" /></svg>
                  <span>Clear chat</span>
                </button>
                <button role="menuitem" className="danger" onClick={() => { setChatMenuOpen(false); removeChat(true) }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" /></svg>
                  <span>Delete chat</span>
                </button>
              </div>
            </>}
          </div>
        </header>
        {securityOpen && <section className="security-panel">
          <h2>Verify device safety codes</h2>
          <p>First devices are trusted automatically on first use. Compare safety codes independently to verify identity. Additional devices require verification.</p>
          {devices.length === 0 && <p>Loading device keys. Both people must sign in to Message Me first.</p>}
          {devices.map((device) => <div key={`${device.uid}:${device.id}`} className="device-row">
            <strong>{device.uid === profile?.uid ? 'Your device' : (other?.displayName ?? 'Other user’s device')}{device.id === localPublic?.id ? ' · This browser' : ''}</strong>
            <code>{device.code}</code>
            <div className="device-actions">
              <span>{device.verified ? 'Verified' : device.trusted ? 'Trusted on first use' : 'Unverified'}</span>
              {!device.verified && <button className="text-button" onClick={() => confirmDevice(device)}>Mark verified</button>}
              {device.uid === profile?.uid && device.id !== localPublic?.id && <button className="text-button" onClick={() => removeDevice(device)}>Revoke</button>}
            </div>
          </div>)}
          {devices.some((device) => !device.verified) && <button className="primary-button" onClick={confirmAllDevices}>Verify all</button>}
          <button className="text-button" onClick={() => setDeviceRevision((value) => value + 1)}>Refresh devices</button>
        </section>}
        <div className="message-scroll" ref={scrollArea} onScroll={(event) => {
          const element = event.currentTarget
          nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
        }} aria-live="polite">
          {visibleMessages.length === 0 && <p className="empty-messages">Send the first message to begin.</p>}
          {visibleMessages.map((message) => <div key={message.id} className={`message-row ${message.senderId === profile?.uid ? 'mine' : ''}`}>
            <div className="bubble">{message.attachment
              ? <FileMessage chatId={selected} messageId={message.id} attachment={message.attachment} />
              : message.image ? <ImageMessage chatId={selected} messageId={message.id} image={message.image} onLoad={() => {
                  if (nearBottom.current && scrollArea.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight
                }} />
              : <p>{message.text}</p>}<time>{message.security === 'legacy' ? 'Earlier unencrypted message · ' : message.security === 'unverified' ? 'Unverified device · ' : message.security === 'first-use' ? 'First-use trust · ' : ''}{formatTime(message.createdAt)}{message.senderId === profile?.uid ? ` · ${messageStatus(message)}` : ''}</time>
              {message.senderId === profile?.uid && message.createdAt && <button type="button" className="text-button delete-message" onClick={() => removeMessage(message)}>Delete</button>}
            </div>
          </div>)}
        </div>
        {peerTyping && <p className="typing-indicator" role="status">{other?.displayName ?? 'Contact'} is typing…</p>}
        <form className="composer" onSubmit={submitMessage}>
          <label className={`text-button photo-button ${sending || !localPublic || !selectedChat ? 'disabled' : ''}`} aria-label="Attach a file">
            <span aria-hidden="true">🔗</span> Attach
            <input type="file" className="sr-only" disabled={sending || !localPublic || !selectedChat} onChange={submitImage} />
          </label>
          <label className="sr-only" htmlFor="message">Message</label>
          <input id="message" placeholder="Write a message…" value={draft} maxLength={4000} onChange={(event) => { setDraft(event.target.value); updateTyping(event.target.value) }} onBlur={stopTyping} autoComplete="off" />
          <button className="primary-button" disabled={sending || !localPublic || !selectedChat || !draft.trim()}>{sending ? 'Sending…' : 'Send'}</button>
        </form>
      </> : <div className="empty-state">
        <div className="empty-icon" aria-hidden="true"><span>•••</span></div>
        <h2>Your conversations</h2>
        <p>Find someone by their Google email, or select a chat to continue.</p>
      </div>)}
    </section>
    </main>
    {dialog === 'profile' && <Modal title="Edit profile" onClose={() => { if (!savingProfile) setDialog(null) }}>
      <form className="profile-form" onSubmit={submitProfile}>
        <label htmlFor="display-name">Display name</label>
        <input id="display-name" value={editName} onChange={(event) => setEditName(event.target.value)} maxLength={80} required autoFocus />
        <p className="muted small">This name appears in your conversations.</p>
        {dialogError && <p className="error-note" role="alert">{dialogError}</p>}
        <button className="primary-button" disabled={savingProfile || !editName.trim()}>{savingProfile ? 'Saving…' : 'Save profile'}</button>
      </form>
    </Modal>}
    {dialog === 'about' && <Modal title="About Message Me" onClose={() => setDialog(null)}>
      <p className="dialog-copy">Message Me is a Google sign-in chat app with experimental encrypted messaging. Device safety codes are available in Security details.</p>
      <p className="developer-credit">Designed &amp; developed by <strong>Prasanna Pandarkar</strong>.</p>
    </Modal>}
  </div>
}
