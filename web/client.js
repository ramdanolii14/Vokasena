import {device, seal, openBox, random, chunk, aes, b64, un64, maxFile, forgetMedia} from './vault.js'

async function request(path, options, binary=false) {
  const response = await fetch('/api/'+path, {...options, signal:AbortSignal.timeout(45000)})
  if (binary && response.ok) return new Uint8Array(await response.arrayBuffer())
  const data = await response.json()
  if (!response.ok) {
    if (response.status === 401 && path !== 'login') window.dispatchEvent(new Event('logout'))
    if (response.status === 403 && data.error === 'Akun diblokir') window.dispatchEvent(new Event('ban'))
    throw Object.assign(Error(data.error),{status:response.status})
  }
  return data
}
export function api(path, data={}) {
  return request(path,{method:'POST',body:JSON.stringify(data),headers:{'Content-Type':'application/json'}})
}
const partPath = (id,i) => 'media/'+id+'/'+i
const alive = m => {
  if (m.kind===1) return Date.now() < (m.created+86400)*1000
  return !m.pending || Date.now() < (m.created+7*86400)*1000
}
const expiry = m => m.kind === 1 ? (m.created+86400)*1000 : 0

export class Client {
  contacts = new Map()
  history = new Map()
  receiving = new Set()
  sending = Promise.resolve()
  stopped = false

  constructor(events) {
    this.events = events
  }

  async start(me) {
    this.me = me
    const db = this.db = await device(me.email)
    if (db.pub !== me.public) throw Error('Kunci lokal berbeda. Gunakan perangkat asal.')
    for (const id of await db.keys('contacts')) this.contacts.set(id,await db.read('contacts',id))
    const ids = await db.keys('history')
    for (let i=0; i<ids.length; i+=80) {
      await Promise.all(ids.slice(i,i+80).map(async id => {
        const m = await db.read('history',id)
        if (m) this.history.set(id,m)
      }))
    }
    await this.expire()
    this.connect()
    this.timer = setInterval(()=>this.sync(), 60000)
    document.addEventListener('visibilitychange',()=>{
      if (!document.hidden) this.sync()
    })
  }

  async expire() {
    for (const [id,m] of this.history) {
      if (!alive(m)) {
        this.history.delete(id)
        await this.db.remove('history',id)
        await forgetMedia(this.db,m.media)
        this.events.update()
      }
    }
  }

  async contact(data) {
    const p = await api('contact',data)
    if (p.id === this.me.id) throw Error('Pilih kontak lain')
    const old = this.contacts.get(p.id)
    if (old && old.public !== p.public) throw Error('Kunci kontak berubah. Pengiriman dihentikan.')
    p.saved = Boolean(old?.saved || data.email)
    await this.db.save('contacts',p.id,p)
    this.contacts.set(p.id,p)
    return p
  }

  connect() {
    if (this.stopped) return
    const ws = this.ws = new WebSocket(location.origin.replace(/^http/,'ws')+'/live')
    ws.onopen = () => this.events.online(true)
    ws.onmessage = ({data}) => {
      if (data === 'sync') this.sync()
      else window.dispatchEvent(new Event(data))
    }
    ws.onclose = () => {
      this.events.online(false)
      if (!this.stopped) setTimeout(()=>this.connect(),3000+Math.random()*3000)
    }
  }

  stop() {
    this.stopped = true
    clearInterval(this.timer)
    this.ws?.close()
  }

  async keep(m) {
    await this.db.save('history',m.id,m)
    this.history.set(m.id,m)
  }

  // Serialize user sends, including uploads. Calls use a separate signaling channel.
  send(peer, body, file=null, kind=0) {
    const task = () => this.transmit(peer,body,file,kind)
    if (kind === 2) return task()
    const work = this.sending.then(task).finally(()=>{ this.inFlight = null })
    this.sending = work.catch(()=>{})
    return work
  }

  async transmit(peer, body, file, kind) {
    if (this.stopped) throw Error('Sesi tidak aktif')
    const m = {id:random(), kind, sender:this.me.id, to:peer.id, media:'', state:0}
    if (file) {
      if (!file.size || file.size > maxFile) throw Error('Ukuran berkas harus 1 byte sampai 4 GB')
      const {id} = await api('allocate',{to:peer.id,size:file.size})
      m.media = id
      const raw = crypto.getRandomValues(new Uint8Array(32))
      const key = await aes(raw)
      const info = {key:b64(raw),size:file.size,type:file.type.split(';')[0],name:file.name.slice(0,200)}
      try {
        for (let i=0; i*chunk<file.size; i++) {
          const plain = await file.slice(i*chunk,(i+1)*chunk).arrayBuffer()
          const cipher = await seal(key,plain,id+':'+i)
          await request(partPath(id,i),{method:'PUT',body:cipher})
          await this.db.put('chunks',[id,i],cipher)
          this.events.progress(Math.min(100,Math.round((i+1)*chunk/file.size*100)))
        }
      } catch(e) {
        await forgetMedia(this.db,id)
        throw e
      } finally { this.events.progress(0) }
      body = {...body,file:info}
    }
    const box = await this.db.encrypt(peer,m,body)
    const packet = {id:m.id,to:m.to,kind,media:m.media,box}
    let result
    if (kind !== 2) this.inFlight = m.id
    try { result = await api('send',packet) }
    catch(e) {
      if (e.status || kind === 2) throw e
      result = await api('send',packet)
    }
    Object.assign(m,result,{body})
    if (kind !== 2) {
      if (m.media) await this.db.save('media',m.media,{...body.file,expires:expiry(m)})
      await this.keep(m)
      this.events.update()
      this.sync()
    }
    return m
  }

  async accept(m, progress) {
    if (this.receiving.has(m.id) || this.receiving.size>=2) throw Error('Tunggu unduhan lain selesai')
    const space = await navigator.storage.estimate()
    if (space.quota-space.usage < m.body.file.size*1.01) throw Error('Ruang penyimpanan browser tidak cukup')
    this.receiving.add(m.id)
    try { await this.download({...m,pending:false},progress) }
    finally { this.receiving.delete(m.id) }
  }

  async download(m, progress) {
    const f = m.body.file
    if (!Number.isSafeInteger(f?.size) || f.size<1 || f.size>maxFile) throw Error('Ukuran media salah')
    const key = await aes(un64(f.key))
    for (let i=0; i*chunk<f.size; i++) {
      if (this.stopped || !alive(m)) throw Error('Transfer berhenti')
      const cached = await this.db.get('chunks',[m.media,i])
      const cipher = cached || await request(partPath(m.media,i),{},true)
      const plain = await openBox(key,cipher,m.media+':'+i)
      if (plain.byteLength !== Math.min(chunk,f.size-i*chunk)) throw Error('Media tidak lengkap')
      if (!cached) await this.db.put('chunks',[m.media,i],cipher)
      if (progress) progress(Math.min(100,Math.round((i+1)*chunk/f.size*100)))
    }
    await this.db.save('media',m.media,{...f,expires:expiry(m)})
    await this.keep(m)
    await api('ack',{ids:[m.id],state:1})
    this.events.update()
  }

  async sync() {
    if (this.stopped) return
    if (this.syncing) { this.again = true; return }
    this.syncing = true
    try {
      await this.expire()
      let after = 0
      do {
        const {inbox, receipts} = await api('sync',{after})
        const done = [[],[],[]]
        for (const [id,state] of receipts) {
          const m = this.history.get(id)
          if (!m && !this.stopped && this.inFlight === id) continue
          if (m && m.state < state) await this.keep({...m,state})
          done[state].push(id)
        }
        for (const state of [1,2]) {
          if (done[state].length) await api('ack',{state,ids:done[state],receipt:true})
        }
        if (receipts.length) this.events.update()
        const delivered = [], signals = []
        for (const m of inbox) {
          after = m.seq
          if (this.receiving.has(m.id)) continue
          try {
            const peer = this.contacts.get(m.sender) || await this.contact({id:m.sender})
            m.to = this.me.id
            m.body = await this.db.decrypt(peer,m)
            delete m.box
            if (!m.body || typeof m.body.type !== 'string') throw Error('Pesan tidak valid')
            if (m.kind === 2) {
              signals.push(m.id)
              await this.events.signal(peer,m.body)
            } else if (this.history.has(m.id)) {
              if (!this.history.get(m.id).pending) delivered.push(m.id)
            } else if (m.media && (m.body.file?.size>32*1024*1024 || !peer.saved)) {
              await this.keep({...m,pending:true})
              this.events.update()
            } else if (m.media) {
              if (this.receiving.size >= 2) continue
              this.receiving.add(m.id)
              this.download(m).then(()=>setTimeout(()=>this.sync(),100))
                .catch(this.events.error).finally(()=>this.receiving.delete(m.id))
            } else {
              await this.keep(m)
              delivered.push(m.id)
            }
          } catch(e) { this.events.error(e) }
        }
        if (delivered.length) {
          await api('ack',{ids:delivered,state:1})
          this.events.update()
        }
        if (signals.length) await api('ack',{ids:signals,state:2})
        if (inbox.length < 32 && receipts.length < 100) break
      } while (!this.stopped)
    } catch(e) { this.events.error(e) }
    finally {
      this.syncing = false
      if (this.again) { this.again = false; this.sync() }
    }
  }

  async read(list) {
    const unread = list.filter(m=>m.to===this.me.id && !m.pending && !m.read && !m.reading)
    if (!unread.length || document.hidden) return
    for (const m of unread) m.reading = true
    try {
      for (let i=0;i<unread.length;i+=100) {
        const page = unread.slice(i,i+100)
        await api('ack',{ids:page.map(m=>m.id),state:2})
        for (const m of page) {
          delete m.reading
          await this.keep({...m,read:true})
        }
      }
      this.events.update()
    } finally {
      for (const m of unread) delete m.reading
    }
  }
}
