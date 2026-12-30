import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
import VoiceRecorder from './components/VoiceRecorder'
import EmojiPicker from './components/EmojiPicker'
import { changeReaction, REACTIONS, watchReactions, type Reaction } from './services/reactions'
import { heartbeat, setPresenceSharing, watchPresence } from './services/presence'
import { deleteMessages, pinMessage, unpinMessage, watchPin } from './services/pins'
import { canEditMessage, markMessageSeen } from './services/seen'
import { inviteMember, leaveGroup, promoteMember, respondInvite, watchInvites, type GroupInvite } from './services/groups'
import TopBar from './components/TopBar'
import Modal from './components/Modal'
import AkshayPanel from './components/AkshayPanel'
import {
  createGroup, editMessage, findByEmail, loadAttachment, loadImage, openChat, registerProfile, saveProfile, sendMessage, watchChats, watchMessages, watchProfile,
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

function ActionIcon({ name }: { name: 'pin' | 'select' | 'forward' | 'reply' | 'edit' | 'delete' | 'close' }) {
  const paths = {
    pin: 'm15 3 6 6-4 1-4 5-1 4-7-7 4-1 5-4 1-4ZM9 15l-6 6',
    select: 'M9 12l3 3 8-9M20 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10',
    forward: 'm14 5 7 7-7 7v-5c-6 0-9 2-11 5 0-7 4-10 11-10V5Z',
    reply: 'm10 5-7 7 7 7v-5c6 0 9 2 11 5 0-7-4-10-11-10V5Z',
    edit: 'm4 16 12-12 4 4L8 20H4v-4ZM14 6l4 4',
    delete: 'M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5',
    close: 'm6 6 12 12M18 6 6 18',
  }
  return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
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
  const [reactions, setReactions] = useState<Reaction[]>([])
  const [messageMenu, setMessageMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [moreReactions, setMoreReactions] = useState(false)
  const [editAllowed, setEditAllowed] = useState(false)
  const seenMessages = useRef(new Set<string>())
  const [forwardFilter, setForwardFilter] = useState('')
  const menuElement = useRef<HTMLDivElement>(null)
  const [pinnedId, setPinnedId] = useState<string | null>(null)
  const [pinnedMessage, setPinnedMessage] = useState<ChatMessage | null>(null)
  const [selectedMessages, setSelectedMessages] = useState<string[] | null>(null)
  const [forwardIds, setForwardIds] = useState<string[] | null>(null)
  const [forwardTargets, setForwardTargets] = useState<string[]>([])
  const forwardedPairs = useRef(new Set<string>())
  const [actionBusy, setActionBusy] = useState(false)
  const [pinPreviewOpen, setPinPreviewOpen] = useState(false)
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [editing, setEditing] = useState<ChatMessage | null>(null)
  const [lifetime, setLifetime] = useState(0)
  const [searchMessages, setSearchMessages] = useState('')
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([])
  const [olderLoading, setOlderLoading] = useState(false)
  const [olderEnd, setOlderEnd] = useState(false)
  const selectedRef = useRef<string | null>(null)
  const olderStops = useRef<(() => void)[]>([])
  const olderPages = useRef(new Map<number, ChatMessage[]>())
  const prependPosition = useRef<{ height: number; top: number } | null>(null)
  const [groupOpen, setGroupOpen] = useState(false)
  const [invites, setInvites] = useState<GroupInvite[]>([])
  const [membersOpen, setMembersOpen] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteSelection, setInviteSelection] = useState<string[]>([])
  const [groupName, setGroupName] = useState('')
  const [groupMembers, setGroupMembers] = useState<string[]>([])
  const [groupFilter, setGroupFilter] = useState('')
  const [shareOnline, setShareOnline] = useState(false)
  const [peerOnline, setPeerOnline] = useState(false)
  const [now, setNow] = useState(Date.now)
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
  const [dialog, setDialog] = useState<'profile' | 'about' | 'credits' | null>(null)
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
  selectedRef.current = selected
  const otherId = !selectedChat?.groupName ? selectedChat?.participants.find((id) => id !== profile?.uid) : undefined
  const securityIds = selectedChat?.participants.slice().sort().join('|') ?? ''
  const groupAdmins = selectedChat?.admins ?? (selectedChat?.createdBy ? [selectedChat.createdBy] : [])
  const isGroupAdmin = !!profile && groupAdmins.includes(profile.uid)
  const other = otherId ? profiles[otherId] : undefined
  const listedChats = chats.filter((chat) => !(clears[chat.id]?.hidden && isCleared(chat.lastMessageAt, clears[chat.id])))
  const groupContacts = [...new Set(listedChats.filter(chat => !chat.groupName && chat.participants.length === 2)
    .flatMap(chat => chat.participants.filter(id => id !== profile?.uid)))].map(id => ({ id, profile: profiles[id] }))
    .sort((a, b) => (a.profile?.displayName ?? a.id).localeCompare(b.profile?.displayName ?? b.id))
  // Wait for the clear marker so cleared messages never flash on screen.
  const visibleMessages = selected && clears[selected] !== undefined
    ? [...olderMessages.filter(old => !messages.some(message => message.id === old.id)), ...messages].filter((message) => !isCleared(message.createdAt, clears[selected]) && (!message.expiresAt || message.expiresAt.toMillis() > now)) : []
  const shownMessages = searchMessages.trim() ? visibleMessages.filter(message => (message.text || message.attachment?.name || '').toLowerCase().includes(searchMessages.trim().toLowerCase())) : visibleMessages
  const incomingIds = shownMessages.filter(message => message.senderId !== profile?.uid && message.createdAt).map(message => message.id).join('|')
  const reactionIds = visibleMessages.filter(message => message.createdAt).map(message => message.id).sort().join('|')
  const clearsReady = !!chatIds && chatIds.split('|').every((id) => clears[id] !== undefined)
  const clearKey = chatIds.split('|').filter(Boolean).map((id) => `${id}:${clears[id]?.clearedAt.toMillis() ?? 0}`).join('|')

  useEffect(() => {
    setInvites([])
    if (!profile) return
    return watchInvites(profile.uid, setInvites, error => setNotice(`Could not load invitations. ${errorText(error)}`))
  }, [profile?.uid])
  useEffect(() => { setMembersOpen(false); setInviteOpen(false); setInviteSelection([]) }, [selected])

  useEffect(() => {
    if (!selected || !profile || !foreground || assistantOpen || !scrollArea.current || !incomingIds || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.messageId
        if (!entry.isIntersecting || !id) continue
        const key = `${selected}:${id}`
        if (seenMessages.current.has(key)) { observer.unobserve(entry.target); continue }
        seenMessages.current.add(key)
        void markMessageSeen(selected, id).then(() => observer.unobserve(entry.target)).catch(() => seenMessages.current.delete(key))
      }
    }, { root: scrollArea.current, threshold: 0.25 })
    const ids = new Set(incomingIds.split('|'))
    scrollArea.current.querySelectorAll<HTMLElement>('[data-message-id]').forEach(element => { if (ids.has(element.dataset.messageId ?? '')) observer.observe(element) })
    return () => observer.disconnect()
  }, [selected, profile?.uid, foreground, assistantOpen, incomingIds])

  useEffect(() => {
    setEditAllowed(false)
    const message = [...messages, ...olderMessages].find(item => item.id === messageMenu?.id)
    if (!selected || !message?.createdAt || message.senderId !== profile?.uid) return
    let active = true
    void canEditMessage(selected, message.id, message.createdAt.toMillis()).then(allowed => { if (active) setEditAllowed(allowed) }).catch(() => {})
    return () => { active = false }
  }, [selected, messageMenu?.id, messages, olderMessages, profile?.uid])

  useEffect(() => {
    setReplyTo(null); setEditing(null); setSearchMessages(''); setMessageMenu(null); setPinPreviewOpen(false)
    setSelectedMessages(null); setForwardIds(null); setForwardTargets([]); forwardedPairs.current.clear(); setPinnedId(null); setPinnedMessage(null)
    setLifetime(selected && profile ? Number(localStorage.getItem(`message-me:timer:${profile.uid}:${selected}`) || 0) : 0)
    setOlderMessages([]); setOlderLoading(false); setOlderEnd(false)
    prependPosition.current = null
    return () => { olderStops.current.forEach(stop => stop()); olderStops.current = []; olderPages.current.clear() }
  }, [selected, profile?.uid])

  useEffect(() => {
    if (!selected) return
    return watchPin(selected, setPinnedId, error => setNotice(`Could not load pinned message. ${errorText(error)}`))
  }, [selected])
  useEffect(() => {
    setPinnedMessage(null)
    if (!selected || !pinnedId || !localPublic) return
    return watchMessages(selected, localPublic.uid, items => setPinnedMessage(items[0] ?? null),
      error => setNotice(`Could not load pinned message. ${errorText(error)}`), undefined, pinnedId)
  }, [selected, pinnedId, localPublic, trustRevision])
  useEffect(() => {
    if (!pinnedMessage?.expiresAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [pinnedMessage?.expiresAt])

  useLayoutEffect(() => {
    const area = scrollArea.current, position = prependPosition.current
    if (!area || !position) return
    area.scrollTop = position.top + area.scrollHeight - position.height
    prependPosition.current = null
  }, [olderMessages])

  function changeLifetime(value: number) {
    setLifetime(value)
    if (selected && profile) localStorage.setItem(`message-me:timer:${profile.uid}:${selected}`, String(value))
    setChatMenuOpen(false)
  }

  function loadOlder() {
    const before = [...olderMessages, ...messages].find(message => message.createdAt)
    if (!selected || !localPublic || !before || olderLoading || olderEnd || (!olderStops.current.length && messages.length < 100)) return
    const chatId = selected
    const page = olderStops.current.length
    setOlderLoading(true)
    const stop = watchMessages(chatId, localPublic.uid, items => {
      if (selectedRef.current !== chatId) return
      if (scrollArea.current) prependPosition.current = { height: scrollArea.current.scrollHeight, top: scrollArea.current.scrollTop }
      olderPages.current.set(page, items)
      const merged = [...new Map([...olderPages.current.values()].flat().map(item => [item.id, item])).values()]
      merged.sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0) || a.id.localeCompare(b.id))
      setOlderMessages(merged)
      setOlderLoading(false)
      if (olderStops.current.length === page + 1) setOlderEnd(items.length < 100)
    }, error => { prependPosition.current = null; setOlderLoading(false); setNotice(`Could not load older messages. ${errorText(error)}`) }, before)
    olderStops.current.push(stop)
  }
  useEffect(() => {
    if (![...messages, ...olderMessages].some(message => message.expiresAt)) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [messages, olderMessages])
  useEffect(() => {
    if (!profile) { setShareOnline(false); return }
    return watchPresence(profile.uid, enabled => setShareOnline(enabled))
  }, [profile?.uid])
  useEffect(() => {
    if (!profile || !shareOnline) return
    const pulse = () => { if (document.visibilityState === 'visible') void heartbeat(profile.uid) }
    pulse()
    const timer = window.setInterval(pulse, 60000)
    document.addEventListener('visibilitychange', pulse)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', pulse) }
  }, [profile?.uid, shareOnline])
  useEffect(() => {
    setPeerOnline(false)
    if (!otherId) return
    return watchPresence(otherId, (_, online) => setPeerOnline(online))
  }, [otherId])

  useEffect(() => {
    setReactions([])
    setMessageMenu(null)
    if (!selected || !reactionIds) return
    return watchReactions(selected, reactionIds.split('|'), setReactions, error => setNotice(`Could not load reactions. ${errorText(error)}`))
  }, [selected, reactionIds])

  async function reactToMessage(messageId: string, emoji: string) {
    if (!selected || !profile) return
    const existing = reactions.find(item => item.messageId === messageId && item.uid === profile.uid)
    setMessageMenu(null)
    try { await changeReaction(selected, messageId, profile.uid, emoji, existing?.emoji === emoji) }
    catch (error) { setNotice(`Could not update reaction. ${errorText(error)}`) }
  }

  useEffect(() => {
    if (!messageMenu) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMessageMenu(null) }
    window.addEventListener('keydown', close)
    window.addEventListener('resize', closeOnResize)
    function closeOnResize() { setMessageMenu(null) }
    return () => { window.removeEventListener('keydown', close); window.removeEventListener('resize', closeOnResize) }
  }, [messageMenu])

  function openMessageMenu(id: string, x: number, y: number) {
    setMoreReactions(false)
    setMessageMenu({ id, x: Math.max(8, x), y: Math.max(8, y) })
  }

  useLayoutEffect(() => {
    const element = menuElement.current
    if (!messageMenu || !element) return
    const x = Math.max(8, Math.min(messageMenu.x, window.innerWidth - element.offsetWidth - 8))
    const y = Math.max(8, Math.min(messageMenu.y, window.innerHeight - element.offsetHeight - 8))
    if (x !== messageMenu.x || y !== messageMenu.y) setMessageMenu({ ...messageMenu, x, y })
  }, [messageMenu, moreReactions])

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
    // Clear markers arrive independently. Wait for them before opening unread
    // listeners so each marker does not restart every chat's listeners.
    if (!clearsReady) return
    const ids = chatIds.split('|')
    setUnread((current) => Object.fromEntries(Object.entries(current).filter(([id]) => ids.includes(id))))
    const stops = ids.map((id) => watchUnread(id, profile.uid, clears[id]?.clearedAt ?? null, (value) => {
      setUnread((current) => ({ ...current, [id]: value }))
    }, (error) => setNotice(`Could not load unread counts. ${errorText(error)}`)))
    return () => stops.forEach((stop) => stop())
  }, [profile, chatIds, clearKey, clearsReady])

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
    if (!localPublic || !profile || !securityIds) return
    let active = true
    Promise.all(securityIds.split('|').map(id => listDevices(id, localPublic))).then((lists) => {
      if (active) {
        const next = lists.flat()
        setDevices(next)
        setTrustRevision((value) => value + 1)
        if (next.some((device) => !device.trusted) || lists.some((list) => list.length === 0)) setSecurityOpen(true)
      }
    }).catch((error: unknown) => { if (active) { setNotice(errorText(error)); setSecurityOpen(true) } })
    return () => { active = false }
  }, [localPublic, profile, securityIds, deviceRevision])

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

  async function submitGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || busy) return
    setBusy(true); setNotice('')
    try {
      const members = groupMembers.filter(id => groupContacts.some(contact => contact.id === id))
      if (members.length < 2 || members.length > 7) throw new Error('Select 2–7 people from your chats.')
      const id = await createGroup(profile.uid, members, groupName)
      closeGroup(); selectChat(id)
    } catch (error) { setNotice(`Could not create group. ${errorText(error)}`) }
    finally { setBusy(false) }
  }

  function closeGroup() {
    setGroupOpen(false); setGroupName(''); setGroupMembers([]); setGroupFilter(''); setNotice('')
  }

  async function handleInvite(id: string, accept: boolean) {
    if (!profile || actionBusy) return
    setActionBusy(true); setNotice('')
    try { await respondInvite(profile.uid, id, accept); if (accept) selectChat(id) }
    catch (error) { setNotice(`Could not respond to invitation. ${errorText(error)}`) }
    finally { setActionBusy(false) }
  }

  async function handleLeaveGroup() {
    if (!selectedChat?.groupName || !profile || !window.confirm('Leave this group? You will need a new invitation to rejoin.')) return
    setActionBusy(true)
    try { await leaveGroup(selectedChat.id, profile.uid, selectedChat.participants, groupAdmins); setSelected(null); setMobileChat(false); setMembersOpen(false) }
    catch (error) { setNotice(`Could not leave group. ${errorText(error)}`) }
    finally { setActionBusy(false) }
  }

  async function sendInvites() {
    if (!selectedChat?.groupName || !profile || !isGroupAdmin || actionBusy) return
    setActionBusy(true); setNotice('')
    try {
      for (const uid of inviteSelection) {
        await inviteMember(selectedChat.id, uid, selectedChat.groupName, profile.uid)
        setInviteSelection(current => current.filter(id => id !== uid))
      }
      setInviteOpen(false)
    } catch (error) { setNotice(`Could not send all invitations. ${errorText(error)}`) }
    finally { setActionBusy(false) }
  }

  async function handlePromote(uid: string) {
    if (!selectedChat || !isGroupAdmin) return
    try { await promoteMember(selectedChat.id, uid) }
    catch (error) { setNotice(`Could not promote member. ${errorText(error)}`) }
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
      if (editing) {
        if (!editing.createdAt || !await canEditMessage(chatId, editing.id, editing.createdAt.toMillis())) throw new Error('The edit window has ended.')
        await editMessage(chatId, profile.uid, selectedChat.participants, editing, text)
      }
      else await sendMessage(chatId, profile.uid, selectedChat.participants, text, {
        lifetime, reply: replyTo ? { id: replyTo.id, senderId: replyTo.senderId, text: (replyTo.expiresAt ? 'Disappearing message' : replyTo.text || replyTo.attachment?.name || 'Attachment').slice(0, 160) } : undefined,
      })
      setDraft((current) => current.trim() === text ? '' : current)
      setEditing(null); setReplyTo(null)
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

  async function submitVoice(file: File): Promise<boolean> {
    if (!selected || !selectedChat || !profile || !localPublic || sending) return false
    setSending(true)
    setNotice('')
    try {
      await sendMessage(selected, profile.uid, selectedChat.participants, { data: new Uint8Array(await file.arrayBuffer()), file })
      nearBottom.current = true
      return true
    } catch (error) {
      setNotice(`Voice message could not be sent. ${errorText(error)}`)
      return false
    } finally { setSending(false) }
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

  function toggleSelected(id: string) {
    setSelectedMessages(current => current?.includes(id) ? current.filter(item => item !== id) : [...(current ?? []), id])
  }

  async function togglePin(id: string) {
    setMessageMenu(null)
    if (!selected || !profile) return
    try { if (pinnedId === id) await unpinMessage(selected); else await pinMessage(selected, id, profile.uid) }
    catch (error) { setNotice(`Could not update pin. ${errorText(error)}`) }
  }

  async function deleteSelection() {
    if (!selected || !profile || !selectedMessages?.length || actionBusy) return
    const items = visibleMessages.filter(message => selectedMessages.includes(message.id))
    if (items.length !== selectedMessages.length || items.some(message => message.senderId !== profile.uid)) return
    if (!window.confirm(`Delete ${items.length} message(s) for everyone? This cannot be undone.`)) return
    setActionBusy(true)
    try {
      const ids = items.map(item => item.id)
      for (let offset = 0; offset < ids.length; offset += 20) {
        const chunk = ids.slice(offset, offset + 20)
        await deleteMessages(selected, chunk)
        setSelectedMessages(current => current?.filter(id => !chunk.includes(id)) ?? null)
      }
      setSelectedMessages(null)
    } catch (error) { setNotice(`Could not delete all messages. ${errorText(error)}`) }
    finally { setActionBusy(false) }
  }

  async function forwardSelection() {
    const targets = forwardTargets.map(id => chats.find(chat => chat.id === id)).filter((chat): chat is Chat => !!chat)
    if (!selected || !profile || !localPublic || !targets.length || targets.length > 5 || !forwardIds?.length || actionBusy) return
    if (forwardIds.some(id => !visibleMessages.some(message => message.id === id && message.security !== 'unavailable' && !message.expiresAt))) {
      setNotice('Unavailable or disappearing messages cannot be forwarded. Remove them from the selection first.')
      return
    }
    setActionBusy(true)
    try {
      for (const target of targets) for (const id of forwardIds) {
        const pair = `${target.id}:${id}`
        if (forwardedPairs.current.has(pair)) continue
        const message = visibleMessages.find(item => item.id === id)
        if (!message || message.security === 'unavailable' || message.expiresAt) throw new Error('Unavailable or disappearing messages cannot be forwarded.')
        if (message.attachment || message.image) {
          const blob = message.attachment ? await loadAttachment(selected, id, message.attachment) : await loadImage(selected, id, message.image!)
          const file = new File([blob], message.attachment?.name ?? 'image.jpg', { type: blob.type })
          await sendMessage(target.id, profile.uid, target.participants, { data: new Uint8Array(await file.arrayBuffer()), file }, { forwarded: true })
        } else await sendMessage(target.id, profile.uid, target.participants, message.text, { forwarded: true })
        forwardedPairs.current.add(pair)
      }
      setForwardIds(null); setForwardTargets([]); setForwardFilter(''); setSelectedMessages(null); forwardedPairs.current.clear()
    } catch (error) { setNotice(`Forwarding stopped. Remaining messages were not sent. ${errorText(error)}`) }
    finally { setActionBusy(false) }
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
      shareOnline={shareOnline} onShareOnline={profile ? enabled => {
        void setPresenceSharing(profile.uid, enabled).catch(error => setNotice(`Could not change online status. ${errorText(error)}`))
      } : undefined}
      onEdit={profile ? editProfile : undefined} onSignOut={logout} onAbout={() => setDialog('about')}
      onCredits={() => setDialog('credits')}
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
          <button type="button" className="create-group-button" onClick={() => setGroupOpen(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="9" cy="8" r="3" /><path d="M3 19v-2a6 6 0 0 1 12 0v2M17 8h5m-2.5-2.5v5" />
            </svg><span>Create group</span>
          </button>
        {profileError && <div className="error-note profile-error" role="alert">
          <p>{profileError}</p>
          <button type="button" className="text-button" disabled={busy} onClick={retryProfile}>Retry profile setup</button>
        </div>}
        {notice && !selected && <p className="error-note profile-error" role="alert">{notice}</p>}
        {found && <div className="search-result"><Avatar name={found.displayName} /><div className="account-info"><strong>{found.displayName}</strong><span>{found.email}</span></div><button className="text-button" disabled={busy} onClick={() => startChat(found)}>Chat</button></div>}
        {searched && !found && <p className="muted small">No account found. They need to sign in to Message Me first.</p>}
      </section>
      {!!invites.length && <section className="group-invites">
        <h2>Group invitations</h2>
        {invites.map(invite => <div className="invite-card" key={invite.id}>
          <strong>{invite.groupName}</strong><span>Invited by {profiles[invite.invitedBy]?.displayName ?? 'a group admin'}</span>
          <div><button className="primary-button" disabled={actionBusy} onClick={() => void handleInvite(invite.id, true)}>Accept</button>
            <button className="text-button" disabled={actionBusy} onClick={() => void handleInvite(invite.id, false)}>Decline</button></div>
        </div>)}
      </section>}
      <section className="conversation-section">
        {notice && selected && <div className="error-note sidebar-notice" role="alert">{notice}</div>}
        <h2>Conversations <span className="count">{listedChats.length}</span></h2>
        {chatsLoading
          ? <p className="muted small" role="status">Loading conversations…</p>
          : listedChats.length === 0 && <p className="muted small">Your conversations will appear here.</p>}
        <div className="chat-list">{listedChats.map((chat) => {
          const peerId = chat.participants.find((id) => id !== profile?.uid)
          const peer = peerId ? profiles[peerId] : undefined
          const name = chat.groupName ?? peer?.displayName ?? peer?.email ?? 'Conversation'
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
    </aside>
    <section className="conversation">
      {notice && selected && !assistantOpen && <div className="error-note banner" role="alert">{notice}<button className="text-button" onClick={() => setNotice('')}>Dismiss</button></div>}
      <div className="akshay-panel" hidden={!assistantOpen}>
        <AkshayPanel key={user.uid} user={user} onBack={() => { setAssistantOpen(false); setMobileChat(false) }} />
      </div>
      {!assistantOpen && (selected ? <>
        <header className="conversation-header">
          <button className="back-button text-button" onClick={() => setMobileChat(false)}>Back</button>
          <Avatar name={selectedChat?.groupName ?? other?.displayName ?? 'Chat'} />
          <div className="account-info"><strong>{selectedChat?.groupName ?? other?.displayName ?? 'Conversation'}</strong><span>{selectedChat?.groupName ? `${selectedChat.participants.length} members` : peerOnline ? 'Online' : other?.email ?? 'Private chat'}</span></div>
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
                <button role="menuitem" onClick={() => { setMembersOpen(true); setChatMenuOpen(false) }}><ActionIcon name="select" /><span>{selectedChat?.groupName ? 'Group members & admin' : 'Contact info'}</span></button>
                <button role="menuitem" onClick={() => { setSecurityOpen((value) => !value); setChatMenuOpen(false) }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
                  <span>{securityOpen ? 'Hide security details' : 'Security details'}</span>
                </button>
                <label className="chat-timer-setting">Disappearing messages
                  <select aria-label="Disappearing messages timer" value={lifetime} onChange={event => changeLifetime(Number(event.target.value))}>
                    <option value={0}>Off</option><option value={3600}>1 hour</option><option value={86400}>1 day</option>
                    <option value={604800}>7 days</option><option value={2592000}>30 days</option>
                  </select>
                </label>
                <div className="chat-menu-divider" />
                <button role="menuitem" onClick={() => { setChatMenuOpen(false); removeChat(false) }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" /></svg>
                  <span>Clear chat</span>
                </button>
                <button role="menuitem" className="danger" onClick={() => { setChatMenuOpen(false); removeChat(true) }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" /></svg>
                  <span>Delete chat</span>
                </button>
                {selectedChat?.groupName && <button role="menuitem" className="danger" onClick={() => { setChatMenuOpen(false); void handleLeaveGroup() }}><ActionIcon name="close" /><span>Leave group</span></button>}
              </div>
            </>}
          </div>
        </header>
        {securityOpen && <section className="security-panel">
          <h2>Verify device safety codes</h2>
          <p>First devices are trusted automatically on first use. Compare safety codes independently to verify identity. Additional devices require verification.</p>
          {devices.length === 0 && <p>Loading device keys. Both people must sign in to Message Me first.</p>}
          {devices.map((device) => <div key={`${device.uid}:${device.id}`} className="device-row">
            <strong>{device.uid === profile?.uid ? 'Your device' : `${profiles[device.uid]?.displayName ?? 'Member'} · device`}{device.id === localPublic?.id ? ' · This browser' : ''}</strong>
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
        {pinnedId && (!pinnedMessage?.expiresAt || pinnedMessage.expiresAt.toMillis() > now) && <div className="pinned-banner">
          <button type="button" className="pinned-preview" onClick={() => {
            if (visibleMessages.some(message => message.id === pinnedId)) {
              setSearchMessages('')
              window.setTimeout(() => document.getElementById(`message-${pinnedId}`)?.scrollIntoView({ block: 'center' }), 0)
            } else setPinPreviewOpen(true)
          }}><span>📌 Pinned message</span><small>{pinnedMessage?.text || pinnedMessage?.attachment?.name || (pinnedMessage?.image ? 'Image' : 'Message unavailable')}</small></button>
          <button type="button" className="text-button" onClick={() => selected && void unpinMessage(selected).catch(error => setNotice(errorText(error)))}>Unpin</button>
        </div>}
        {selectedMessages !== null && <div className="selection-bar">
          <strong>{selectedMessages.length} selected</strong>
          <button type="button" className="text-button" disabled={!selectedMessages.length || actionBusy} onClick={() => { setForwardIds(selectedMessages); setForwardTargets([]); forwardedPairs.current.clear(); setNotice('') }}>Forward</button>
          <button type="button" className="text-button context-delete" disabled={!selectedMessages.length || actionBusy || visibleMessages.some(message => selectedMessages.includes(message.id) && message.senderId !== profile?.uid)} onClick={deleteSelection}>Delete</button>
          <button type="button" className="text-button" disabled={actionBusy} onClick={() => setSelectedMessages(null)}>Cancel</button>
        </div>}
        <div className="message-tools">
          <input aria-label="Search loaded messages" placeholder="Search messages…" value={searchMessages} onChange={event => setSearchMessages(event.target.value)} />
        </div>
        <div className="message-scroll" ref={scrollArea} onScroll={(event) => {
          setMessageMenu(null)
          const element = event.currentTarget
          nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
          if (element.scrollTop < 80) loadOlder()
        }} aria-live="polite">
          {olderLoading && <div className="older-loading-anchor"><span className="older-loading" role="status"><i aria-hidden="true" /> Loading earlier messages</span></div>}
          {visibleMessages.length === 0 && <p className="empty-messages">Send the first message to begin.</p>}
          {searchMessages && !shownMessages.length && <p className="empty-messages">No matches in loaded messages. Scroll to the top to search earlier messages.</p>}
          {shownMessages.map((message) => <div key={message.id} id={`message-${message.id}`} data-message-id={message.id} className={`message-row ${message.senderId === profile?.uid ? 'mine' : ''}`}>
            {selectedMessages !== null && <input className="message-select" type="checkbox" aria-label="Select message" checked={selectedMessages.includes(message.id)} onChange={() => toggleSelected(message.id)} />}
            <div className="bubble" onContextMenu={event => {
              if (!message.createdAt) return
              event.preventDefault()
              openMessageMenu(message.id, event.clientX, event.clientY)
            }}>{selectedChat?.groupName && message.senderId !== profile?.uid && <strong className="group-sender">{profiles[message.senderId]?.displayName ?? 'Member'}</strong>}
              {message.reply && <button type="button" className="reply-quote" onClick={() => document.getElementById(`message-${message.reply?.id}`)?.scrollIntoView({ block: 'center' })}>{message.reply.text}</button>}{message.attachment
              ? <FileMessage chatId={selected} messageId={message.id} attachment={message.attachment} />
              : message.image ? <ImageMessage chatId={selected} messageId={message.id} image={message.image} onLoad={() => {
                  if (nearBottom.current && scrollArea.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight
                }} />
              : <p>{message.text}</p>}<time>{message.editedAt ? 'Edited · ' : ''}{message.expiresAt ? 'Disappearing · ' : ''}{message.security === 'legacy' ? 'Earlier unencrypted message · ' : message.security === 'unverified' ? 'Unverified device · ' : message.security === 'first-use' ? 'First-use trust · ' : ''}{formatTime(message.createdAt)}{message.senderId === profile?.uid && !selectedChat?.groupName ? ` · ${messageStatus(message)}` : ''}</time>
              {message.createdAt && profile && <div className="message-reactions">
                {REACTIONS.map(emoji => {
                  const matches = reactions.filter(item => item.messageId === message.id && item.emoji === emoji)
                  return matches.length > 0 && <button key={emoji} type="button" className="reaction-chip"
                    aria-label={`React ${emoji}, ${matches.length} reactions`} aria-pressed={matches.some(item => item.uid === profile.uid)}
                    onClick={() => reactToMessage(message.id, emoji)}>{emoji} {matches.length}</button>
                })}
              </div>}
              {message.createdAt && <button type="button" className="text-button message-menu-trigger" aria-label="Message actions"
                onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); openMessageMenu(message.id, rect.left, rect.bottom) }}>⋯</button>}
            </div>
          </div>)}
        </div>
        {peerTyping && <p className="typing-indicator" role="status">{other?.displayName ?? 'Contact'} is typing…</p>}
        <form className="composer" onSubmit={submitMessage}>
          {(replyTo || editing) && <div className="composer-quote">{editing ? 'Editing message' : `Replying to ${replyTo?.text || replyTo?.attachment?.name || 'attachment'}`}
            <button type="button" className="text-button" onClick={() => { setReplyTo(null); setEditing(null); if (editing) setDraft('') }}>Cancel</button></div>}
          <div className="composer-controls">
          <VoiceRecorder key={`voice-${selected}`} disabled={sending || !localPublic || !selectedChat} onSend={submitVoice} />
          <label className={`text-button photo-button ${sending || !localPublic || !selectedChat ? 'disabled' : ''}`} aria-label="Attach a file">
            <span aria-hidden="true">🔗</span> Attach
            <input type="file" className="sr-only" disabled={sending || !localPublic || !selectedChat} onChange={submitImage} />
          </label>
          <EmojiPicker key={`emoji-${selected}`} disabled={sending || !localPublic || !selectedChat} onPick={emoji => {
            const input = document.getElementById('message') as HTMLInputElement | null
            if (!input) return
            const start = input.selectionStart ?? draft.length
            const end = input.selectionEnd ?? start
            const next = draft.slice(0, start) + emoji + draft.slice(end)
            if (next.length > 4000) return
            setDraft(next); updateTyping(next)
            input.focus()
            requestAnimationFrame(() => input.setSelectionRange(start + emoji.length, start + emoji.length))
          }} />
          <label className="sr-only" htmlFor="message">Message</label>
          <input id="message" placeholder="Write a message…" value={draft} maxLength={4000} onChange={(event) => { setDraft(event.target.value); updateTyping(event.target.value) }} onBlur={stopTyping} autoComplete="off" />
          <button className="primary-button" disabled={sending || !localPublic || !selectedChat || !draft.trim()}>{sending ? 'Sending…' : 'Send'}</button>
          </div>
        </form>
      </> : <div className="empty-state">
        <div className="empty-icon" aria-hidden="true"><span>•••</span></div>
        <h2>Your conversations</h2>
        <p>Find someone by their Google email, or select a chat to continue.</p>
      </div>)}
    </section>
    </main>
    {messageMenu && <div className="message-menu-overlay" onMouseDown={() => setMessageMenu(null)} onContextMenu={event => { event.preventDefault(); setMessageMenu(null) }}>
      <div ref={menuElement} className="message-context-menu" role="dialog" aria-label="Message actions" style={{ left: messageMenu.x, top: messageMenu.y }}
        onMouseDown={event => event.stopPropagation()}>
        <div className="reaction-heading"><strong>React</strong><button type="button" className="reaction-more" aria-label={moreReactions ? 'Fewer reactions' : 'More reactions'} aria-expanded={moreReactions} onClick={() => setMoreReactions(value => !value)}>{moreReactions ? '−' : '+'}</button></div>
        <div className="reaction-picker">{(moreReactions ? REACTIONS : REACTIONS.slice(0, 6)).map(emoji => <button key={emoji} type="button" autoFocus={emoji === REACTIONS[0]}
          className="reaction-chip" aria-label={`React ${emoji}`} onClick={() => reactToMessage(messageMenu.id, emoji)}>{emoji}</button>)}</div>
        <button type="button" className="text-button" onClick={() => void togglePin(messageMenu.id)}><ActionIcon name="pin" />{pinnedId === messageMenu.id ? 'Unpin message' : 'Pin message'}</button>
        <button type="button" className="text-button" onClick={() => { setSelectedMessages([messageMenu.id]); setMessageMenu(null) }}><ActionIcon name="select" />Select message</button>
        <button type="button" className="text-button" onClick={() => { setForwardIds([messageMenu.id]); setForwardTargets([]); forwardedPairs.current.clear(); setNotice(''); setMessageMenu(null) }}><ActionIcon name="forward" />Forward</button>
        <button type="button" className="text-button" onClick={() => {
          const message = [...messages, ...olderMessages].find(item => item.id === messageMenu.id)
          if (message) { setReplyTo(message); setEditing(null) }
          setMessageMenu(null)
        }}><ActionIcon name="reply" />Reply</button>
        {editAllowed && [...messages, ...olderMessages].some(message => message.id === messageMenu.id && message.senderId === profile?.uid && !message.attachment && !message.image && message.security !== 'unavailable' && message.security !== 'legacy') &&
          <button type="button" className="text-button" onClick={() => {
            const message = [...messages, ...olderMessages].find(item => item.id === messageMenu.id)
            if (message) { setEditing(message); setReplyTo(null); setDraft(message.text) }
            setMessageMenu(null)
          }}><ActionIcon name="edit" />Edit message</button>}
        {[...messages, ...olderMessages].some(message => message.id === messageMenu.id && message.senderId === profile?.uid) &&
          <button type="button" className="text-button context-delete" onClick={() => {
            const message = [...messages, ...olderMessages].find(item => item.id === messageMenu.id)
            setMessageMenu(null)
            if (message) void removeMessage(message)
          }}><ActionIcon name="delete" />Delete</button>}
        <button type="button" className="text-button context-cancel" onClick={() => setMessageMenu(null)}><ActionIcon name="close" />Cancel</button>
      </div>
    </div>}
    {forwardIds && <Modal title="Forward messages" onClose={() => { if (!actionBusy) { setForwardIds(null); setForwardTargets([]); forwardedPairs.current.clear(); setForwardFilter(''); setNotice('') } }}>
      <form className="profile-form" onSubmit={event => { event.preventDefault(); void forwardSelection() }}>
        <p className="muted small">Forward {forwardIds.length} message(s) to an existing chat.</p>
        <input className="forward-search" aria-label="Search destination chats" placeholder="Search contacts or groups…" value={forwardFilter} onChange={event => setForwardFilter(event.target.value)} />
        <fieldset className="forward-list"><legend>Choose chats · {forwardTargets.length}/5</legend>
          {listedChats.filter(chat => chat.id !== selected).map(chat => {
            const peer = chat.participants.find(id => id !== profile?.uid)
            const name = chat.groupName ?? (peer ? profiles[peer]?.displayName ?? profiles[peer]?.email ?? 'Conversation' : 'Conversation')
            const subtitle = chat.groupName ? `${chat.participants.length} members` : peer ? profiles[peer]?.email : ''
            if (!`${name} ${subtitle ?? ''}`.toLowerCase().includes(forwardFilter.trim().toLowerCase())) return null
            return <label key={chat.id} className="forward-contact"><Avatar name={name} />
              <span className="group-member-info"><strong>{name}</strong><small>{subtitle}</small></span>
              <input type="checkbox" checked={forwardTargets.includes(chat.id)} disabled={actionBusy || (!forwardTargets.includes(chat.id) && forwardTargets.length >= 5)}
                onChange={() => setForwardTargets(current => current.includes(chat.id) ? current.filter(id => id !== chat.id) : current.length < 5 ? [...current, chat.id] : current)} />
            </label>
          })}
          {!listedChats.some(chat => chat.id !== selected && `${chat.groupName ?? ''} ${chat.participants.map(id => `${profiles[id]?.displayName ?? ''} ${profiles[id]?.email ?? ''}`).join(' ')}`.toLowerCase().includes(forwardFilter.trim().toLowerCase())) && <p className="muted small">No matching chats.</p>}
        </fieldset>
        {notice && <p className="error-note" role="alert">{notice}</p>}
        <button className="primary-button" disabled={!forwardTargets.length || !forwardIds.length || actionBusy}>{actionBusy ? 'Forwarding…' : 'Forward'}</button>
      </form>
    </Modal>}
    {pinPreviewOpen && <Modal title="Pinned message" onClose={() => setPinPreviewOpen(false)}>
      <p>{pinnedMessage?.text || pinnedMessage?.attachment?.name || (pinnedMessage?.image ? 'Image' : 'Message unavailable')}</p>
    </Modal>}
    {membersOpen && selectedChat && <Modal title={selectedChat.groupName ? 'Group members & admin' : 'Contact info'} onClose={() => setMembersOpen(false)}>
      <div className="group-member-list">
        {selectedChat.participants.filter(id => selectedChat.groupName || id !== profile?.uid).map(id => {
          const person = id === profile?.uid ? profile : profiles[id]
          return <div className="member-detail" key={id}><Avatar name={person?.displayName ?? 'Member'} />
            <span className="group-member-info"><strong>{person?.displayName ?? 'Member'}{id === profile?.uid ? ' (you)' : ''}</strong><small>{person?.email ?? 'Loading contact…'}</small>
              {selectedChat.groupName && groupAdmins.includes(id) && <small>Admin</small>}</span>
            {selectedChat.groupName && isGroupAdmin && !groupAdmins.includes(id) && <button type="button" className="text-button" onClick={() => void handlePromote(id)}>Make admin</button>}
          </div>
        })}
      </div>
      {selectedChat.groupName && <div className="member-actions">
        {isGroupAdmin && <button type="button" className="primary-button" disabled={selectedChat.participants.length >= 8} onClick={() => { setMembersOpen(false); setInviteSelection([]); setInviteOpen(true) }}>Invite members</button>}
        <button type="button" className="text-button context-delete" disabled={actionBusy} onClick={() => void handleLeaveGroup()}>Leave group</button>
      </div>}
    </Modal>}
    {inviteOpen && selectedChat && <Modal title="Invite members" onClose={() => { if (!actionBusy) setInviteOpen(false) }}>
      <div className="group-member-list">
        {groupContacts.filter(contact => !selectedChat.participants.includes(contact.id)).map(contact => <label className="group-member-option" key={contact.id}>
          <Avatar name={contact.profile?.displayName ?? 'Member'} /><span className="group-member-info"><strong>{contact.profile?.displayName ?? 'Member'}</strong><small>{contact.profile?.email}</small></span>
          <input type="checkbox" checked={inviteSelection.includes(contact.id)} disabled={actionBusy || (!inviteSelection.includes(contact.id) && inviteSelection.length >= 8 - selectedChat.participants.length)}
            onChange={() => setInviteSelection(current => current.includes(contact.id) ? current.filter(id => id !== contact.id) : [...current, contact.id])} />
        </label>)}
      </div>
      {notice && <p role="alert" className="error-note">{notice}</p>}
      <button className="primary-button" disabled={!inviteSelection.length || actionBusy} onClick={() => void sendInvites()}>Send invitations</button>
    </Modal>}
    {groupOpen && <Modal title="Create group" onClose={closeGroup}>
      <form className="profile-form" onSubmit={submitGroup}>
        <label htmlFor="group-name">Group name</label>
        <input id="group-name" value={groupName} onChange={event => setGroupName(event.target.value)} maxLength={60} required />
        <fieldset className="group-member-fieldset">
          <legend>Select members · {groupMembers.length}/7</legend>
          <input aria-label="Filter chat contacts" placeholder="Search your chats…" value={groupFilter} onChange={event => setGroupFilter(event.target.value)} />
          <div className="group-member-list">
            {groupContacts.filter(contact => `${contact.profile?.displayName ?? ''} ${contact.profile?.email ?? ''}`.toLowerCase().includes(groupFilter.trim().toLowerCase())).map(contact => {
              const checked = groupMembers.includes(contact.id)
              const name = contact.profile?.displayName ?? contact.profile?.email ?? 'Loading contact…'
              return <label key={contact.id} className="group-member-option">
                <Avatar name={name} />
                <span className="group-member-info"><strong>{name}</strong>{contact.profile?.email && <small>{contact.profile.email}</small>}</span>
                <input type="checkbox" checked={checked} disabled={!checked && groupMembers.length >= 7}
                  onChange={() => setGroupMembers(current => current.includes(contact.id) ? current.filter(id => id !== contact.id) : current.length < 7 ? [...current, contact.id] : current)} />
              </label>
            })}
            {!groupContacts.length && <p className="muted small">Start chats with at least two people first.</p>}
            {!!groupContacts.length && !groupContacts.some(contact => `${contact.profile?.displayName ?? ''} ${contact.profile?.email ?? ''}`.toLowerCase().includes(groupFilter.trim().toLowerCase())) && <p className="muted small">No matching chats.</p>}
          </div>
          <p className="muted small">Select 2–7 people. You are included automatically.</p>
        </fieldset>
        {notice && <p role="alert" className="error-note">{notice}</p>}
        <button className="primary-button" disabled={busy || !groupName.trim() || groupMembers.length < 2}> {busy ? 'Creating…' : 'Create group'}</button>
      </form>
    </Modal>}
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
    </Modal>}
    {dialog === 'credits' && <Modal title="Developer credits" onClose={() => setDialog(null)}>
      <p className="developer-credit">Designed &amp; developed by <strong><a href="https://prasannapandarkar.github.io/Portfolio/" target="_blank" rel="noopener noreferrer">Prasanna Pandarkar</a></strong>.</p>
    </Modal>}
  </div>
}
