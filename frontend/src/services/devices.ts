import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore'
import { firestore } from './firebase'
import { generateDeviceKeys, safetyCode, type DeviceKeys, type PublicDevice } from './sealed'

type LocalDevice = { uid: string; id: string; keys: DeviceKeys }
export type DeviceInfo = PublicDevice & { code: string; verified: boolean; trusted: boolean }
type Pin = { code: string; verified: boolean; trusted?: boolean }

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('message-me-device-keys', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('devices', { keyPath: 'uid' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function readLocal(uid: string): Promise<LocalDevice | undefined> {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('devices', 'readonly').objectStore('devices').get(uid)
      request.onsuccess = () => resolve(request.result as LocalDevice | undefined)
      request.onerror = () => reject(request.error)
    })
  } finally { db.close() }
}

async function saveIfAbsent(candidate: LocalDevice): Promise<LocalDevice> {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('devices', 'readwrite')
      const store = transaction.objectStore('devices')
      const request = store.get(candidate.uid)
      let chosen = candidate
      request.onsuccess = () => {
        if (request.result) chosen = request.result as LocalDevice
        else store.add(candidate)
      }
      transaction.oncomplete = () => resolve(chosen)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally { db.close() }
}

function asPublic(local: LocalDevice): PublicDevice {
  return { uid: local.uid, id: local.id, encryptionPublic: local.keys.encryptionPublic, signingPublic: local.keys.signingPublic }
}

export async function registerDevice(uid: string): Promise<LocalDevice> {
  if (!globalThis.isSecureContext || !crypto.subtle || !globalThis.indexedDB) {
    throw new Error('Encrypted chat requires HTTPS or localhost and browser storage.')
  }
  // Ask the browser not to evict keys and verified devices when storage runs low.
  void navigator.storage?.persist?.().catch(() => {})
  let local = await readLocal(uid)
  if (!local) {
    const keys = await generateDeviceKeys()
    local = await saveIfAbsent({ uid, id: crypto.randomUUID().replaceAll('-', ''), keys })
  }
  const ref = doc(firestore, 'users', uid, 'devices', local.id)
  let remote = await getDoc(ref)
  const publicDevice = asPublic(local)
  if (!remote.exists()) {
    try {
      await setDoc(ref, {
        encryptionPublic: publicDevice.encryptionPublic, signingPublic: publicDevice.signingPublic,
        active: true, createdAt: serverTimestamp(),
      })
    } catch (error) {
      // A second tab may have registered this same device.
      remote = await getDoc(ref)
      if (!remote.exists()) throw error
    }
  }
  if (remote.exists() && (!remote.data().active || remote.data().encryptionPublic !== publicDevice.encryptionPublic
    || remote.data().signingPublic !== publicDevice.signingPublic)) {
    throw new Error('This device was revoked or its public keys changed. Use a new browser profile to register a new device.')
  }
  return local
}

export async function localDevice(uid: string): Promise<LocalDevice> {
  const local = await readLocal(uid)
  if (!local) throw new Error('Set up this browser’s encryption keys first.')
  return local
}

function pinKey(device: PublicDevice, viewerUid: string): string {
  return `message-me:device-pin:v2:${viewerUid}:${device.uid}:${device.id}`
}

export async function inspectDevice(device: PublicDevice, current: PublicDevice): Promise<DeviceInfo> {
  const code = await safetyCode(device)
  const key = pinKey(device, current.uid)
  const stored = localStorage.getItem(key)
  const pin = stored ? JSON.parse(stored) as Pin : null
  const oldPin = localStorage.getItem(`message-me:device-pin:v2:${device.uid}:${device.id}`)
  if (!pin && oldPin && (JSON.parse(oldPin) as Pin).code !== code) {
    throw new Error('A device safety code changed. Stop and verify the device independently.')
  }
  if (pin && pin.code !== code) throw new Error('A device safety code changed. Stop and verify the device independently.')
  const isCurrent = current?.uid === device.uid && current.id === device.id
  if (isCurrent && (current.encryptionPublic !== device.encryptionPublic || current.signingPublic !== device.signingPublic)) {
    throw new Error('This browser’s registered public keys have changed.')
  }
  const verified = isCurrent || pin?.verified === true
  const trusted = verified || pin?.trusted === true
  if (!pin || (isCurrent && !pin.verified)) localStorage.setItem(key, JSON.stringify({ code, verified, trusted }))
  return { ...device, code, verified, trusted }
}

export async function listDevices(uid: string, current: PublicDevice): Promise<DeviceInfo[]> {
  const result = await getDocs(query(collection(firestore, 'users', uid, 'devices'), where('active', '==', true), limit(11)))
  if (result.size > 10) throw new Error('This account has more than 10 active devices.')
  const devices = await Promise.all(result.docs.map((item) => inspectDevice({
    uid, id: item.id, encryptionPublic: item.data().encryptionPublic as string, signingPublic: item.data().signingPublic as string,
  }, current)))
  const accountPin = `message-me:account-pin:v2:${current.uid}:${uid}`
  if (devices.length === 1 && !localStorage.getItem(accountPin)) {
    const first = devices[0]
    localStorage.setItem(accountPin, first.id)
    localStorage.setItem(pinKey(first, current.uid), JSON.stringify({ code: first.code, verified: first.verified, trusted: true }))
    first.trusted = true
  }
  return devices
}

export async function getDevice(uid: string, id: string, current: PublicDevice): Promise<DeviceInfo> {
  const result = await getDoc(doc(firestore, 'users', uid, 'devices', id))
  if (!result.exists()) throw new Error('The sender’s device key is unavailable.')
  const data = result.data()
  return inspectDevice({ uid, id, encryptionPublic: data.encryptionPublic as string, signingPublic: data.signingPublic as string }, current)
}

export function verifyDevice(device: DeviceInfo, viewerUid: string): void {
  localStorage.setItem(pinKey(device, viewerUid), JSON.stringify({ code: device.code, verified: true, trusted: true }))
  const accountPin = `message-me:account-pin:v2:${viewerUid}:${device.uid}`
  if (!localStorage.getItem(accountPin)) localStorage.setItem(accountPin, device.id)
}

export async function revokeDevice(uid: string, id: string): Promise<void> {
  await updateDoc(doc(firestore, 'users', uid, 'devices', id), { active: false })
}

export function publicDevice(local: LocalDevice): PublicDevice {
  return asPublic(local)
}
