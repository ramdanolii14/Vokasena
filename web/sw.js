// Serve local encrypted media on demand. Range reads avoid a 4 GB Blob in memory.
import {database, aes, un64, chunk, openBox} from './vault.js'
self.addEventListener('install', e => e.waitUntil(self.skipWaiting()))
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  const path = url.pathname.match(/^\/local\/([a-f0-9]{64})\/([a-f0-9]{32})$/)
  if (url.origin === location.origin && path) e.respondWith(local(e.request,path[1],path[2]))
})
async function local(req, name, id) {
  const db = await database(name)
  const info = await db.read('media',id)
  if (!info || (info.expires && Date.now() >= info.expires)) {
    db.close()
    return new Response(null,{status:404})
  }
  const {size,type} = info
  const key = await aes(un64(info.key))
  const range = req.headers.get('Range')?.match(/^bytes=(\d+)-(\d*)$/)
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Math.min(size-1, Number(range[2])) : size-1
  if (start > end) {
    db.close()
    return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}})
  }
  const safe = /^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|mp4|ogg|wav|webm)|video\/(mp4|webm|ogg))$/.test(type)
  const headers = {
    'Content-Type':safe ? type : 'application/octet-stream',
    'Content-Length':String(end-start+1), 'Accept-Ranges':'bytes',
    'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy':'same-origin'
  }
  if (!safe) headers['Content-Disposition'] = 'attachment'
  if (range) headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+size
  let i = Math.floor(start/chunk)
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const data = await db.get('chunks',[id,i])
        const plain = await openBox(key,data,id+':'+i)
        const offset = i++ * chunk
        controller.enqueue(new Uint8Array(plain).subarray(Math.max(0,start-offset),end-offset+1))
        if (i*chunk > end) {
          controller.close()
          db.close()
        }
      } catch(e) {
        db.close()
        controller.error(e)
      }
    },
    cancel:db.close
  })
  return new Response(stream,{headers,status:range ? 206 : 200})
}
