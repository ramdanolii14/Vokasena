import {api, Client} from './client.js'
import {device, digest} from './vault.js'
import {icon} from './icons.js'
import {calls} from './calls.js'

const $ = id => document.getElementById(id)
const main = document.querySelector('main')
const modal = $('modal')
const content = $('content')
const thread = $('thread')
const nav = document.querySelector('nav')
const tabs = {chat:'Chat',snap:'VSnap',contacts:'Kontak',admin:'Admin'}
const types = {image:'Galeri',camera:'Kamera',file:'Dokumen',pin:'Lokasi',contacts:'Kontak',
  poll:'Polling',sticker:'Stiker',mic:'Pesan suara',video:'Video',vote:'Suara polling'}
const date = ts => new Date(ts*1000).toLocaleDateString('id',{day:'numeric',month:'short',year:'numeric'})
const time = ts => new Date(ts*1000).toLocaleTimeString('id',{hour:'2-digit',minute:'2-digit'})
const size = n => n>=1e9 ? (n/1e9).toFixed(2)+' GB' : n>=1e6 ? (n/1e6).toFixed(1)+' MB' : Math.ceil(n/1000)+' KB'
let tab='chat', peer, page=0, timer, recorder, stamp='', visible=80, viewedSnap
const client = new Client({
  update:render, error:toast,
  online(ok){ $('status').classList.toggle('on',ok); $('status').title = ok?'Terhubung':'Menyambungkan' },
  signal:(p,b)=>rtc.signal(p,b),
  progress(value) {
    $('progress').hidden = !value
    $('progress').textContent = 'Mengunggah '+value+'%'
  }
})
const rtc = calls(client,toast)
function toast(e) {
  const el = $('toast')
  const parent = document.querySelector('dialog[open]') || document.body
  parent.append(el)
  el.textContent = e.message || e
  el.hidden = false
  clearTimeout(timer)
  timer = setTimeout(()=>{ el.hidden=true },4200)
}
function el(tag,text,cls) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
const safe = fn => (...args) => Promise.resolve().then(()=>fn(...args)).catch(toast)
function button(label,fn,name,cls) {
  const b = el('button',label,cls)
  b.type = 'button'
  if (name) b.prepend(icon(name))
  b.onclick = safe(fn)
  return b
}
function popup(title,...children) {
  modal.querySelector('h3').textContent = title
  content.replaceChildren(...children)
  if (!modal.open) modal.showModal()
}
function input(label,value='',type='text') {
  const x = el('input')
  Object.assign(x,{placeholder:label,value,type,required:true,'ariaLabel':label})
  return x
}
function form(title,entries,action,submit='Simpan') {
  const f = el('form')
  const b = el('button',submit,'primary')
  for (const [name,node] of entries) {
    const label = el('label',name)
    label.append(node)
    f.append(label)
  }
  f.append(b)
  f.onsubmit = async e=>{
    e.preventDefault()
    b.disabled=true
    try { await action(); if (content.contains(f)) modal.close() }
    catch (e) { toast(e) }
    finally { b.disabled=false }
  }
  popup(title,f)
}
function avatar(p) {
  const node = el('span',p.name.slice(0,1).toUpperCase(),'avatar'+(parseInt(p.id[0],16)%2?' alt':''))
  if (p.photo?.startsWith('https://')) {
    const img = el('img',null,'avatar')
    img.alt=''
    img.referrerPolicy='no-referrer'
    img.onload=()=>node.replaceWith(img)
    img.src=p.photo
  }
  return node
}
function copy(title,subtitle) {
  const c = el('div',null,'copy')
  c.append(el('strong',title),el('small',subtitle))
  return c
}
function item(p,subtitle,action,active=false) {
  const b=button('',action,null,'item'+(active?' active':''))
  b.append(avatar(p),copy(p.name,subtitle))
  return b
}
function summary(m) {
  const b=m.body
  return String(b.text || types[b.type] || 'Pesan')
}
function match(p) {
  return (p.name+' '+p.email).toLowerCase().includes($('search').value.toLowerCase())
}
function select(name) {
  tab=name
  page=0
  $('search').value=''
  if (name!=='chat') closeRoom()
  render()
}
function render() {
  if (!client.me || client.stopped) return
  for (const child of nav.children) child.classList.toggle('active',child.dataset.tab===tab)
  $('title').textContent=tabs[tab]
  $('new').replaceChildren(icon(tab==='admin'?'search':'attach'),
    {snap:'Buat VSnap',chat:'Chat baru',contacts:'Kontak',admin:'Muat ulang'}[tab])
  $('search').parentNode.hidden=tab==='admin'
  const list=$('list')
  const all=[...client.history.values()].sort((a,b)=>a.seq-b.seq)
  if (tab!=='admin') list.replaceChildren()
  if (tab==='contacts') {
    for (const p of [...client.contacts.values()].filter(match).sort((a,b)=>a.name.localeCompare(b.name))) {
      list.append(item(p,p.email,()=>info(p)))
    }
  } else if (tab==='snap') {
    const own = new Set()
    for (const m of all.filter(m=>m.kind===1).reverse()) {
      const mine=m.sender===client.me.id
      const p=mine?client.me:client.contacts.get(m.sender)
      if (!p || !match(p)) continue
      if (mine && own.has(m.body.batch)) continue
      if (mine) own.add(m.body.batch)
      const b=item(p,(mine?'Saya · ':'')+time(m.created)+' · '+summary(m),()=>snap(m,p))
      if (!mine&&!m.read) b.append(el('span','Baru','badge'))
      list.append(b)
    }
  } else if (tab==='chat') {
    const groups = new Map()
    for (const m of all.filter(m=>!m.kind).reverse()) {
      const id = m.sender===client.me.id ? m.to : m.sender
      if (!groups.has(id)) groups.set(id,{last:m,count:0})
      if (m.to===client.me.id && !m.read) groups.get(id).count++
    }
    for (const [id,{last,count}] of groups) {
      const p=client.contacts.get(id)
      if (!p || !match(p)) continue
      const b=item(p,(last.sender===client.me.id?'Anda · ':'')+summary(last),()=>room(p),id===peer?.id)
      const meta=el('div',null,'meta')
      meta.append(el('small',date(last.created)===date(Date.now()/1000)?time(last.created):date(last.created)))
      if (count) meta.append(el('span',count,'badge'))
      b.append(meta)
      list.append(b)
    }
  }
  if (!list.children.length && tab!=='admin') {
    const empty=el('div',null,'empty')
    empty.append(icon(tab),el('p',$('search').value?'Tidak ada hasil':{
      chat:'Belum ada chat. Cari teman lewat email untuk mulai mengobrol.',
      snap:'Bagikan momen selama 24 jam dengan kontak pilihanmu.',
      contacts:'Tambahkan kontak lewat alamat email.'}[tab]))
    list.append(empty)
  }
  if (viewedSnap && !client.history.has(viewedSnap)) modal.close()
  if (peer) display(all.filter(m=>m.kind===0 && [m.sender,m.to].includes(peer.id)))
}

function room(p) {
  modal.close()
  if (peer?.id!==p.id) {
    $('message').value=''
    stamp=''
    thread.replaceChildren()
    visible=80
  }
  tab='chat'
  peer=p
  $('room').hidden=false
  $('welcome').hidden=true
  main.classList.add('open')
  $('person').replaceChildren(avatar(p),copy(p.name,p.email))
  render()
  client.contact({id:p.id}).then(fresh=>{
    if (peer?.id===p.id) {
      peer=fresh
      $('person').replaceChildren(avatar(fresh),copy(fresh.name,fresh.email))
    }
  }).catch(toast)
}
function closeRoom() {
  peer=null
  main.classList.remove('open')
  $('room').hidden=true
  $('welcome').hidden=false
  observer.disconnect()
}
const observer=new IntersectionObserver(entries=>{
  if (!peer || modal.open || $('call').open || document.hidden) return
  const messages=entries.filter(e=>e.isIntersecting).map(e=>client.history.get(e.target.dataset.id)).filter(Boolean)
  const polls=new Set(messages.filter(m=>m.body.type==='poll').map(m=>m.id))
  if (polls.size) {
    for (const m of client.history.values()) {
      if (m.sender===peer.id && m.body.type==='vote' && polls.has(m.body.poll)) messages.push(m)
    }
  }
  client.read(messages).catch(toast)
},{root:thread})
function observe() {
  observer.disconnect()
  for (const row of thread.querySelectorAll('[data-id]')) observer.observe(row)
}
function display(messages) {
  const recent=messages.filter(m=>m.body.type!=='vote').slice(-visible)
  const next=peer.id+':'+visible+':'+messages.length+':'+recent.map(m=>m.seq+'-'+m.state+'-'+Boolean(m.pending)).join(',')
  if (next===stamp) return
  const bottom=!stamp || thread.scrollHeight-thread.scrollTop-thread.clientHeight < 90
  const before=thread.scrollHeight
  const old=thread.scrollTop
  stamp=next
  const nodes = new Map([...thread.querySelectorAll('[data-id]')].map(node=>[node.dataset.id,node]))
  const fragment=document.createDocumentFragment()
  if (messages.filter(m=>m.body.type!=='vote').length>visible) fragment.append(button('Pesan sebelumnya',()=>{
    visible+=80
    render()
    thread.scrollTop=thread.scrollHeight-before+old
  }))
  let lastDate=''
  for (const m of recent) {
    if (date(m.created)!==lastDate) {
      lastDate=date(m.created)
      fragment.append(el('div',lastDate,'date'))
    }
    const mine=m.sender===client.me.id
    const bubble=nodes.get(m.id)||el('article',null,'bubble'+(mine?' mine':''))
    bubble.dataset.id=m.id
    if (!nodes.has(m.id) || m.body.type==='poll' || (!m.pending && bubble.querySelector('.receive'))) {
      bubble.replaceChildren()
      populate(bubble,m,messages)
    }
    bubble.querySelector('footer')?.remove()
    const foot=el('footer',time(m.created))
    if (mine) {
      const tick=el('span',['✓','✓✓','✓✓'][m.state],m.state===2?'read':'')
      tick.title=['Dikirim','Terkirim','Dibaca'][m.state]
      tick.setAttribute('aria-label',tick.title)
      foot.append(tick)
    }
    bubble.append(foot)
    fragment.append(bubble)
  }
  thread.replaceChildren(fragment)
  thread.scrollTop=bottom?thread.scrollHeight:old
  observe()
}

function populate(parent,m,messages=[]) {
  const b=m.body
  if (b.text) parent.append(el('div',String(b.text)))
  if (m.media && b.file) {
    const f=b.file
    if (m.pending) {
      const download=button('Unduh '+String(f.name)+' · '+size(f.size),async()=>{
        const original=download.textContent
        download.disabled=true
        try {
          await client.accept(m,n=>{download.textContent='Mengunduh '+n+'%'})
          if (m.kind===1 && modal.open) modal.close()
        } finally {
          download.disabled=false
          download.textContent=original
        }
      },null,'receive')
      parent.append(download)
      return
    }
    const url='/local/'+client.db.name+'/'+m.media
    const tag=({image:'img',video:'video',audio:'audio'})[String(f.type).split('/')[0]]
    if (['img','video','audio'].includes(tag) && b.type!=='file') {
      const view=el(tag,null,'media'+(b.type==='sticker'?' sticker':''))
      view.controls=true
      view.preload='metadata'
      view.src=url
      parent.append(view)
    }
    if (b.type!=='sticker') {
      const a=el('a',String(f.name)+' · '+size(f.size))
      a.download=String(f.name)
      a.href=url
      parent.append(a)
    }
  } else if (b.type==='pin' && Number.isFinite(b.lat) && Number.isFinite(b.lon)) {
    const a=el('a','Buka peta · '+b.lat.toFixed(5)+', '+b.lon.toFixed(5))
    a.href='https://www.openstreetmap.org/?mlat='+b.lat+'&mlon='+b.lon+'#map=16/'+b.lat+'/'+b.lon
    a.target='_blank'
    a.rel='noreferrer'
    parent.append(a)
  } else if (b.type==='contacts') {
    parent.append(button(String(b.email),async()=>info(await client.contact({email:String(b.email)})),'contacts'))
  } else if (b.type==='poll' && Array.isArray(b.options)) {
    const votes=new Map()
    for (const v of messages) if (v.body.type==='vote' && v.body.poll===m.id && v.seq>m.seq) votes.set(v.sender,v.body.choice)
    b.options.slice(0,10).forEach((option,i)=>{
      const n=[...votes.values()].filter(v=>v===i).length
      parent.append(button((votes.get(client.me.id)===i?'✓ ':'')+String(option)+' · '+n,
        ()=>client.send(peer,{type:'vote',poll:m.id,choice:i})))
    })
    parent.append(el('small','Pilih satu jawaban'))

  }
}

function add() {
  const email=input('nama@contoh.id','','email')
  form('Tambah kontak',[['Alamat email',email]],async()=>{
    const p=await client.contact({email:email.value})
    if (tab==='contacts') render()
    else room(p)
  },tab==='contacts'?'Simpan':'Mulai chat')
}
async function info(p) {
  const fingerprint=await digest([client.me.public,p.public].sort().join(':'))
  popup('Info kontak',avatar(p),copy(p.name,p.email),el('p','Cocokkan kode keamanan ini dengan kontakmu melalui saluran lain.'),
    el('code',fingerprint.match(/.{8}/g).join(' ')),
    button(p.saved?'Buka chat':'Simpan dan buka chat',async()=>room(await client.contact({email:p.email})),'chat','primary'))
}
function settings() {
  const me=client.me
  const name=input('Nama',me.name)
  const photo=input('https://…',me.photo,'url')
  photo.required=false
  form('Profil saya',[['Nama',name],['Tautan foto publik',photo]],async()=>{
    Object.assign(me,await api('profile',{name:name.value,photo:photo.value}))
    $('profile').replaceChildren(avatar(me))
  })
  content.prepend(el('p',me.email))
  content.append(el('small','Foto diambil langsung dari situs tujuan. Situs tersebut dapat melihat alamat IP pemirsa.'),
    button('Keluar',async()=>{ await api('logout'); location.reload() }))
}
function attachment() {
  const grid=el('div',null,'grid')
  for (const name of ['image','camera','file','pin','contacts','poll','sticker']) {
    grid.append(button(types[name],()=>attach(name),name))
  }
  popup('Kirim lampiran',grid)
}
function attach(type) {
  if (type==='camera' && navigator.userAgent.includes('VokasenaAndroid/')) return captureAndroid(peer).catch(toast)
  const p=peer
  if (type==='poll') {
    const question=input('Pertanyaan')
    const choices=el('textarea')
    choices.rows=4
    choices.required=true
    choices.placeholder='Satu pilihan per baris'
    form('Polling',[['Pertanyaan',question],['Pilihan',choices]],()=>{
      const options=[...new Set(choices.value.split('\n').map(s=>s.trim()).filter(Boolean))]
      if (options.length<2 || options.length>10) throw Error('Masukkan 2 sampai 10 pilihan berbeda')
      return client.send(p,{type,text:question.value,options})
    },'Kirim polling')
  } else if (type==='contacts') {
    const choices=[...client.contacts.values()].filter(c=>c.saved && c.id!==p.id)
    popup('Bagikan kontak',...choices.map(c=>item(c,c.email,()=>{
      modal.close()
      return client.send(p,{type,email:c.email})
    })))
    if (!choices.length) content.append(el('p','Tambahkan kontak lain terlebih dahulu.'))
  } else if (type==='pin') {
    popup('Bagikan lokasi',el('p','Kirim titik lokasi saat ini ke '+p.name+'?'),
      button('Kirim lokasi',()=>{
        modal.close()
        navigator.geolocation.getCurrentPosition(pos=>client.send(p,{
          type,lat:pos.coords.latitude,lon:pos.coords.longitude
        }).catch(toast),toast,{timeout:15000})
      },'pin','primary'))
  } else {
    const picker=input('Lampiran','','file')
    picker.accept=({image:'image/*,video/*',camera:'image/*',sticker:'image/png,image/webp,image/gif,image/jpeg'})[type]||''
    if (type==='camera') picker.capture='environment'
    picker.onchange=safe(async()=>{
      const file=picker.files[0]
      if (!file) return
      if (type==='sticker' && (!picker.accept.split(',').includes(file.type) || file.size>2000000)) {
        throw Error('Pilih gambar PNG, WebP, JPEG, atau GIF hingga 2 MB')
      }
      popup(types[type],el('p',file.name+' · '+size(file.size)),button('Kirim ke '+p.name,()=>{
        modal.close()
        return client.send(p,{type},file)
      },'send','primary'))
    })
    picker.click()
  }
}
async function voice() {
  if (recorder) { recorder.stop(); return }
  const p=peer
  const stream=await navigator.mediaDevices.getUserMedia({audio:true})
  const data=[]
  try {
    const r=recorder=new MediaRecorder(stream)
    $('mic').classList.add('recording')
    $('mic').replaceChildren(icon('stop'))
    $('mic').title='Selesai merekam'
    r.ondataavailable=e=>data.push(e.data)
    const timeout=setTimeout(()=>{if(r.state==='recording')r.stop()},300000)
    r.onstop=()=>{
      clearTimeout(timeout)
      recorder=null
      stream.getTracks().forEach(t=>t.stop())
      $('mic').classList.remove('recording')
      $('mic').replaceChildren(icon('mic'))
      $('mic').title='Rekam suara'
      if (client.stopped) return
      const mime=r.mimeType.split(';')[0]
      const file=new File(data,'Suara.'+mime.split('/')[1],{type:mime})
      const player=el('audio',null,'media')
      player.controls=true
      player.src=URL.createObjectURL(file)
      modal.addEventListener('close',()=>URL.revokeObjectURL(player.src),{once:true})
      popup('Pesan suara',player,button('Kirim ke '+p.name,()=>{
        modal.close()
        return client.send(p,{type:'mic'},file)
      },'send','primary'))
    }
    r.start(1000)
  } catch(e) { stream.getTracks().forEach(t=>t.stop()); recorder=null; throw e }
}
function composeSnap() {
  const audience=[...client.contacts.values()].filter(p=>p.saved)
  if (!audience.length) { popup('VSnap',el('p','Simpan kontak untuk membagikan momen.'),button('Tambah kontak',add)); return }
  const text=el('textarea')
  text.placeholder='Apa kabar hari ini?'
  text.maxLength=2048
  const media=input('Media','','file')
  media.accept='audio/*,video/*,image/*'
  media.required=false
  const select=el('div')
  const boxes=audience.map(p=>{
    const label=el('label',null,'row')
    const box=input(p.name,'','checkbox')
    box.required=false
    label.append(box,document.createTextNode(p.name))
    select.append(label)
    return box
  })
  const batch=crypto.randomUUID()
  form('VSnap baru',[['Teks',text],['Audio, foto, atau video',media],['Penerima · 24 jam',select]],async()=>{
    const file=media.files[0]
    if (!text.value.trim() && !file) throw Error('Tambahkan teks atau media')
    if (!boxes.some(b=>b.checked)) throw Error('Pilih penerima')
    for (let i=0;i<boxes.length;i++) if (boxes[i].checked) {
      await client.send(audience[i],{type:'snap',text:text.value,batch},file,1)
      boxes[i].checked=false
    }
  },'Bagikan')
}
function snap(m,p) {
  viewedSnap=m.id
  const body=el('div',null,'snap')
  populate(body,m)
  popup(p.name,body,el('small','Berakhir '+date(m.created+86400)+' · '+time(m.created)))
  client.read([m]).catch(toast)
}
async function admin() {
  const result=await api('admin',{offset:page*50})
  if (tab!=='admin') return
  const list=$('list')
  const t=result.totals
  const stats=el('div',null,'stats')
  for (const [value,label] of [[t.accounts,'Akun'],[t.messages,'Pesan'],[size(t.uploaded),'Total unggahan'],[size(t.reserved),'Ruang dipesan']]) {
    stats.append(copy(value,label))
  }
  list.replaceChildren(stats,el('small','Urutan berdasarkan total unggahan'))
  for (const user of result.users) {
    const banned=user.banned>Date.now()/1000
    const b=button('',()=>{
      const choices=el('select')
      for (const [seconds,label] of [[3600,'1 jam'],[86400,'1 hari'],[604800,'7 hari'],[-1,'Permanen'],[0,'Buka blokir']]) {
        choices.add(new Option(label,seconds))
      }
      form('Moderasi akun',[['Durasi blokir',choices]],async()=>{
        await api('ban',{id:user.id,seconds:Number(choices.value)})
        await admin()
      },'Terapkan')
      content.prepend(el('strong',user.email),el('p',user.sent+' pesan · '+size(user.traffic)+' diunggah · '+size(user.reserved)+' dipesan'),
        el('p',banned?(user.banned===Number.MAX_SAFE_INTEGER?'Blokir permanen':'Diblokir sampai '+new Date(user.banned*1000).toLocaleString('id')):'Aktif'))
    },null,'item')
    b.append(copy(user.email,(banned?'Diblokir · ':'')+size(user.traffic)+' · '+user.sent+' pesan'))
    b.disabled=user.id===client.me.id
    list.append(b)
  }
  if (page) list.append(button('Sebelumnya',()=>{ page--; return admin() }))
  if (result.more) list.append(button('Berikutnya',()=>{ page++; return admin() }))
}

function quit(ban) {
  client.stop()
  rtc.stop()
  if (recorder?.state==='recording') recorder.stop()
  modal.close()
  main.hidden=true
  $('login').hidden=false
  reset()
  $('hint').textContent=ban?'Akun diblokir oleh admin.':'Sesi berakhir. Silakan masuk kembali.'
}
function reset() {
  $('email').readOnly=$('otp').required=false
  $('reset').hidden=$('codebox').hidden=true
  $('otp').value=''
  $('submit').textContent='Kirim kode'
  $('hint').textContent='Masuk atau buat akun dengan alamat emailmu.'
}
window.addEventListener('ban',()=>quit(true))
window.addEventListener('logout',()=>quit(false))
$('reset').onclick=reset
$('auth').onsubmit=async e=>{
  e.preventDefault()
  const email=$('email').value.trim().toLowerCase()
  $('submit').disabled=true
  try {
    if ($('codebox').hidden) {
      await api('code',{email})
      $('email').readOnly=$('otp').required=true
      $('codebox').hidden=$('reset').hidden=false
      $('submit').textContent='Masuk'
      $('hint').textContent='Periksa emailmu. Kode berlaku selama 5 menit.'
      $('otp').focus()
    } else {
      const db=await device(email)
      db.close()
      await api('login',{email,code:$('otp').value,public:db.pub})
      location.reload()
    }
  } catch(e) { toast(e) }
  finally { $('submit').disabled=false }
}

for (const id of ['phone','video','mic','camera','send','attach','close','back']) $(id).append(icon(id))
$('search').previousElementSibling.append(icon('search'))
$('search').oninput=render
$('back').onclick=()=>{closeRoom(); render()}
$('new').onclick=safe(()=>tab==='snap'?composeSnap():tab==='admin'?admin():add())
$('first').onclick=add
$('profile').onclick=settings
$('person').onclick=safe(()=>info(peer))
$('attach').onclick=attachment
$('camera').onclick=()=>attach('camera')
$('mic').onclick=safe(voice)
$('phone').onclick=()=>rtc.dial(peer,false)
$('video').onclick=()=>rtc.dial(peer,true)
$('close').onclick=()=>modal.close()
modal.onclose=()=>{ viewedSnap=null; observe() }
document.addEventListener('visibilitychange',()=>{ if (!document.hidden) observe() })
$('composer').onsubmit=async e=>{
  e.preventDefault()
  const field=$('message'), text=field.value.trim(), p=peer
  if (!text || !p) return
  field.value=''
  field.focus()
  try { await client.send(p,{type:'text',text}); thread.scrollTop=thread.scrollHeight }
  catch(e) { toast(e); if (!field.value && p===peer) field.value=text }
}
$('message').onkeydown=e=>{
  if (e.key==='Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $('composer').requestSubmit()
  }
}

async function boot() {
  if (!isSecureContext || !navigator.serviceWorker || !navigator.locks) throw Error('Gunakan HTTPS dan browser modern')
  await navigator.serviceWorker.register('/sw.js',{type:'module'})
  await navigator.serviceWorker.ready
  let me
  try { me=await api('me') }
  catch(e) { if (e.status===401) { reset(); return } throw e }
  await client.start(me)
  $('profile').replaceChildren(avatar(me))
  for (const name of Object.keys(tabs)) {
    if (name==='admin' && !me.admin) continue
    const b=button(tabs[name],()=>{ select(name); if(name==='admin') return admin() },name)
    b.dataset.tab=name
    nav.append(b)
  }
  $('login').hidden=true
  main.hidden=false
  render()
}
boot().then(()=>{ document.body.dataset.ready='1' }).catch(e=>{
  if (navigator.userAgent.includes('VokasenaAndroid/')) {
    $('hint').textContent='Server tidak terhubung. Periksa jaringan atau tekan Kembali untuk mengatur server.'
  } else toast(e)
})

// The Android client exports decrypted media only after the system document
// picker has supplied a destination to the Activity.
if (navigator.userAgent.includes('VokasenaAndroid/')) {
  window.addEventListener('message',async event=>{
    const port=event.ports[0]
    if (!port || typeof event.data!=='string' || !event.data.startsWith(location.origin+'/local/')) return
    try {
      const response=await fetch(event.data)
      if (!response.ok) throw Error('Media tidak tersedia')
      const reader=response.body.getReader()
      for (;;) {
        const {done,value}=await reader.read()
        if (done) break
        for (let p=0;p<value.length;p+=196608) {
          let text=''
          const end=Math.min(value.length,p+196608)
          for (let q=p;q<end;q+=8192) text+=String.fromCharCode(...value.subarray(q,Math.min(q+8192,end)))
          await new Promise(resolve=>{
            port.onmessage=()=>resolve()
            port.postMessage('data:'+btoa(text))
          })
        }
      }
      port.postMessage('done')
    } catch(e) { port.postMessage('failed') }
  })
}

async function captureAndroid(p) {
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}})
  const preview=el('video',null,'media')
  preview.autoplay=preview.playsInline=preview.muted=true
  preview.srcObject=stream
  const stop=()=>stream.getTracks().forEach(t=>t.stop())
  modal.addEventListener('close',stop,{once:true})
  popup('Kamera',preview,button('Ambil foto',async()=>{
    if (!preview.videoWidth) throw Error('Kamera sedang disiapkan')
    const canvas=el('canvas')
    canvas.width=preview.videoWidth
    canvas.height=preview.videoHeight
    canvas.getContext('2d').drawImage(preview,0,0)
    stop()
    const jpeg=await new Promise(done=>canvas.toBlob(done,'image/jpeg',0.93))
    if (!jpeg || !modal.open) return
    const file=new File([jpeg],'Kamera-'+Date.now()+'.jpg',{type:'image/jpeg'})
    const view=el('img',null,'media')
    view.src=URL.createObjectURL(file)
    modal.addEventListener('close',()=>URL.revokeObjectURL(view.src),{once:true})
    popup('Kamera',view,button('Kirim ke '+p.name,()=>{
      modal.close()
      return client.send(p,{type:'camera'},file)
    },'send','primary'))
  },'camera','primary'))
}
