// Device identity, encrypted local records and directional chat keys.
const subtle = crypto.subtle
const bytes = s => new TextEncoder().encode(s)
const hex = b => Array.from(new Uint8Array(b), v => v.toString(16).padStart(2, '0')).join('')
export const random = () => hex(crypto.getRandomValues(new Uint8Array(16)))
export const b64 = data => btoa(String.fromCharCode(...new Uint8Array(data)))
export const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export const digest = async s => hex(await subtle.digest('SHA-256', bytes(s)))
export const chunk = 1048576
export const maxFile = 4000000000
export const aes = raw => subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt'])

export async function seal(key, data, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const out = await subtle.encrypt({name:'AES-GCM', iv, additionalData:bytes(context)}, key, data)
  const buf = new Uint8Array(12 + out.byteLength)
  buf.set(iv)
  buf.set(new Uint8Array(out), 12)
  return buf
}
export function openBox(key, data, context) {
  return subtle.decrypt({name:'AES-GCM', iv:data.subarray(0,12), additionalData:bytes(context)},
    key, data.subarray(12))
}

export async function database(name) {
  const req = indexedDB.open('vokasena-1-' + name, 1)
  req.onupgradeneeded = () => {
    for (const store of ['keys','history','contacts','media','chunks']) req.result.createObjectStore(store)
  }
  const db = await new Promise((ok, fail) => {
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error)
  })
  // Wait for transaction completion before acknowledging delivery.
  function op(store, method, ...args) {
    return new Promise((ok, fail) => {
      const read = method.startsWith('get')
      const tx = db.transaction(store, read ? 'readonly' : 'readwrite', {durability:'strict'})
      const r = tx.objectStore(store)[method](...args)
      tx.oncomplete = () => ok(r.result)
      tx.onabort = () => fail(tx.error)
    })
  }
  const get = (s,k) => op(s,'get',k)
  const put = (s,k,v) => op(s,'put',v,k)
  const remove = (s,k) => op(s,'delete',k)
  const keys = s => op(s,'getAllKeys')
  const master = await get('keys','master')
  async function save(s,k,data) {
    const cipher = await seal(master,bytes(JSON.stringify(data)),s+k)
    await put(s,k,cipher)
  }
  async function read(s,k) {
    const data = await get(s,k)
    if (!data) return
    const plain = await openBox(master,data,s+k)
    return JSON.parse(new TextDecoder().decode(plain))
  }
  return {name, get, put, remove, keys, save, read, close:()=>db.close()}
}

export async function device(email) {
  const name = await digest(email)
  return navigator.locks.request('init-'+name, async () => {
    let db = await database(name)
    const curve = {name:'ECDH', namedCurve:'P-256'}
    let identity = await db.get('keys','identity')
    if (!identity) {
      identity = await subtle.generateKey(curve, false, ['deriveBits'])
      await db.put('keys','master',await aes(crypto.getRandomValues(new Uint8Array(32))))
      await db.put('keys','identity',identity)
      db.close()
      db = await database(name)
    }
    const pub = b64(await subtle.exportKey('raw',identity.publicKey))
    const cache = new Map()
    async function shared(peer, sender, target) {
      const dir = sender + ':' + target
      if (!cache.has(dir)) {
        const other = await subtle.importKey('raw',un64(peer.public),curve,false,[])
        const bits = await subtle.deriveBits({name:'ECDH', public:other},identity.privateKey,256)
        const hk = await subtle.importKey('raw',bits,'HKDF',false,['deriveKey'])
        const key = await subtle.deriveKey({name:'HKDF', salt:bytes('vokasena/v1'),
          hash:'SHA-256', info:bytes(dir)},hk,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
        cache.set(dir,key)
      }
      return cache.get(dir)
    }
    function context(m) {
      return [1,m.id,m.sender,m.to,m.kind,m.media].join(':')
    }
    async function encrypt(peer,m,body) {
      const key = await shared(peer,m.sender,m.to)
      const data = bytes(JSON.stringify(body))
      if (data.length > 48000) throw Error('Pesan terlalu panjang')
      return b64(await seal(key,data,context(m)))
    }
    async function decrypt(peer,m) {
      const key = await shared(peer,m.sender,m.to)
      const data = await openBox(key,un64(m.box),context(m))
      return JSON.parse(new TextDecoder().decode(data))
    }
    return {...db,pub,encrypt,decrypt}
  })
}

export async function forgetMedia(db, id) {
  if (!id) return
  await db.remove('chunks', IDBKeyRange.bound([id,0],[id,10000]))
  await db.remove('media', id)
}
