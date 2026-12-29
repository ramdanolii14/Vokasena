import asyncio
import base64

import json
import logging
import os
import re

import smtplib
import ssl
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from email.message import EmailMessage

from aiohttp import web, WSMsgType

from storage import ROOT, Storage, Error, check, uid, CHUNK

log = logging.getLogger("vokasena")
IP_KEY = web.RequestKey('ip', str)
TOKEN_KEY = web.RequestKey('token', str)
EMAIL = re.compile(r"[a-z0-9][a-z0-9_.+-]{0,63}@[a-z0-9.-]+\.[a-z]{2,63}")
CSP = ("default-src 'self'; object-src 'none'; frame-ancestors 'none'; "
       "base-uri 'none'; form-action 'self'; img-src 'self' https: blob:; "
       "media-src 'self' blob:; connect-src 'self'; worker-src 'self'")


def email_of(d):
    email = d['email'].strip().lower()
    check(len(email) <= 254 and EMAIL.fullmatch(email), 'Alamat email tidak valid')
    return email


def mail(email, code):
    msg = EmailMessage()
    msg['From'], msg['To'], msg['Subject'] = os.environ['SMTP_FROM'], email, 'Kode masuk Vokasena'
    msg.set_content(f"Kode Vokasena kamu {code}. Berlaku 5 menit. Jangan bagikan kode ini.")
    with smtplib.SMTP_SSL(os.environ['SMTP_HOST'], int(os.getenv('SMTP_PORT', '465')),
                          timeout=10, context=ssl.create_default_context()) as smtp:
        smtp.login(os.environ['SMTP_USER'], os.environ['SMTP_PASSWORD'])
        smtp.send_message(msg)


class Limits:
    def __init__(self):
        self.counts = {}
        self.minute = -1

    def hit(self, key, cap):
        current = int(time.monotonic() // 60)
        if current != self.minute:
            self.minute = current
            self.counts.clear()
        check(len(self.counts) < 100000 or key in self.counts, 'Server sibuk', 429)
        n = self.counts.get(key, 0)
        check(n < cap, 'Terlalu banyak permintaan. Tunggu satu menit.', 429)
        self.counts[key] = n + 1


class Relay:
    def __init__(self, db, origin, send_code=mail):
        self.db, self.origin, self.send_code = db, origin, send_code
        self.sockets = defaultdict(set)
        self.limits = Limits()
        self.pool = ThreadPoolExecutor(max_workers=12)
        self.slots = asyncio.Semaphore(24)
        self.transfer = asyncio.Semaphore(16)
        self.mail_slots = asyncio.Semaphore(4)

    async def run(self, fn, *args):
        async with self.slots:
            return await asyncio.get_running_loop().run_in_executor(self.pool, fn, *args)

    async def notify(self, ident, event="sync"):
        async def write(ws):
            try:
                await asyncio.wait_for(ws.send_str(event), 2)
                if event != 'sync':
                    await ws.close()
            except (ConnectionError, RuntimeError, asyncio.TimeoutError):
                pass
        await asyncio.gather(*(write(ws) for ws in list(self.sockets.get(ident, ()))))

    @web.middleware
    async def guard(self, req, handler):
        try:
            if req.method != 'GET' or req.path == '/live':
                check(req.headers.get('Origin') == self.origin, 'Origin ditolak', 403)
            if req.path.startswith('/api/') or req.path == '/live':
                ip = req.remote
                if os.getenv('TRUST_LOCAL_PROXY') == '1' and ip in ('127.0.0.1', '::1'):
                    ip = req.headers.get('X-Real-IP', ip)
                self.limits.hit(('ip', ip), 6000)
                req[IP_KEY] = ip
                req[TOKEN_KEY] = req.cookies.get('vs', '')
            response = await handler(req)
        except Error as e:
            response = web.json_response({'error': e.reason}, status=e.status)
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
            response = web.json_response({'error': 'Data tidak valid'}, status=400)
        except web.HTTPException as e:
            response = web.json_response({'error': e.reason}, status=e.status)
        except Exception as e:
            log.error("Request failed (%s)", type(e).__name__)
            response = web.json_response({'error': 'Gangguan server'}, status=500)
        if not response.prepared:
            response.headers.update({'X-Content-Type-Options': 'nosniff',
                                     'Content-Security-Policy': CSP,
                                     'Cache-Control': 'no-store',
                                     'Referrer-Policy': 'no-referrer'})
        return response

    async def api(self, req):
        op, token, db = req.match_info['op'], req[TOKEN_KEY], self.db
        check(req.content_type == 'application/json', 'JSON diperlukan')
        check(req.content_length is not None and req.content_length <= 80000, 'Terlalu besar', 413)
        d = await asyncio.wait_for(req.json(), 10)
        check(isinstance(d, dict))
        run = self.run
        if op in ('code', 'login'):
            email = email_of(d)
            self.limits.hit((op, req[IP_KEY]), 12 if op == 'code' else 40)
            if op == 'code':
                self.limits.hit('mail', 300)
                async with self.mail_slots:
                    code = await run(db.challenge, email)
                    await run(self.send_code, email, code)
                return web.json_response({})
            result = await run(db.login, email, d['code'], d['public'])
            check(result, 'Kode salah atau kedaluwarsa', 401)
            session, ident = result
            await self.notify(ident, 'logout')
            res = web.json_response({})
            res.set_cookie('vs', session, httponly=True, secure=self.origin.startswith('https:'),
                           samesite='Strict', max_age=30 * 86400, path='/')
            return res

        self.limits.hit(('api', token), 1500)
        if op == 'me':
            result = await run(db.who, token)
            result['ice'] = json.loads(os.getenv('ICE_SERVERS', '[]'))
        elif op == 'logout':
            await run(db.logout, token)
            res = web.json_response({})
            res.del_cookie('vs')
            return res
        elif op == 'contact':
            self.limits.hit(('contact', token), 120)
            result = await run(db.lookup, token, d)
        elif op == 'profile':
            result = await run(db.edit, token, d['name'].strip(), d['photo'].strip())
        elif op == 'allocate':
            self.limits.hit(('allocate', token), 30)
            result = await run(db.allocate, token, d)
        elif op == 'send':
            self.limits.hit(('send', token), 180)
            result = await run(db.send, token, d)
            await self.notify(d['to'])
        elif op == 'sync':
            result = await run(db.sync, token, int(d.get('after', 0)))
        elif op == 'ack':
            peers = await run(db.ack, token, d)
            await asyncio.gather(*(self.notify(p) for p in peers))
            result = {}
        elif op == 'admin':
            result = await run(db.dashboard, token, max(0, int(d.get('offset', 0))))
        elif op == 'ban':
            result = await run(db.ban, token, d)
            if result['until']:
                await self.notify(d['id'], 'ban')
        else:
            raise web.HTTPNotFound()
        return web.json_response(result)

    async def chunk(self, req):
        token = req[TOKEN_KEY]
        mid, i = uid(req.match_info['id']), int(req.match_info['index'])
        self.limits.hit(('chunk', token), 5000)
        async with self.transfer:
            if req.method == 'PUT':
                check(req.content_length is not None and 28 < req.content_length <= CHUNK + 28
                      and not req.headers.get('Content-Encoding'), 'Potongan terlalu besar', 413)
                await self.run(self.db.who, token)
                data = await asyncio.wait_for(req.read(), 30)
                await self.run(self.db.chunk, token, mid, i, data)
                return web.json_response({})
            data = await self.run(self.db.chunk, token, mid, i)
            return web.Response(body=data)

    async def live(self, req):
        user = await self.run(self.db.who, req[TOKEN_KEY])
        ident = user['id']
        check(len(self.sockets[ident]) < 4, 'Terlalu banyak koneksi', 429)
        ws = web.WebSocketResponse(heartbeat=40, max_msg_size=128, compress=False)
        await ws.prepare(req)
        self.sockets[ident].add(ws)
        try:
            await ws.send_str('sync')
            async for msg in ws:
                if msg.type in (WSMsgType.TEXT, WSMsgType.BINARY):
                    break
        finally:
            self.sockets[ident].discard(ws)
            if not self.sockets[ident]:
                self.sockets.pop(ident, None)
            await ws.close()
        return ws

    async def maintenance(self, app):
        async def sweep():
            while True:
                try:
                    await self.run(self.db.cleanup)
                except Exception as e:
                    log.error('Cleanup failed (%s)', type(e).__name__)
                await asyncio.sleep(60)
        task = asyncio.create_task(sweep())
        yield
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        self.pool.shutdown()
        if not self.db.test:
            self.db.pool.closeall()

    def app(self):
        async def static(req):
            path = ROOT / 'web' / (req.match_info.get('asset') or 'index.html')
            if not path.is_file():
                raise web.HTTPNotFound()
            return web.FileResponse(path)
        app = web.Application(middlewares=[self.guard], client_max_size=CHUNK + 29,
                              handler_args={'auto_decompress': False})
        app.cleanup_ctx.append(self.maintenance)
        app.router.add_post('/api/{op}', self.api)
        for method in ('PUT', 'GET'):
            app.router.add_route(method, '/api/media/{id}/{index}', self.chunk)
        app.router.add_get('/live', self.live)
        app.router.add_get('/', static)
        app.router.add_get('/{asset:[a-z0-9.-]+}', static)
        return app


if __name__ == '__main__':
    key = base64.b64decode(os.environ['VAULT_KEY'], validate=True)
    origin = os.environ['ORIGIN']
    if len(key) != 32 or not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]+)?|http://localhost:[0-9]+', origin):
        raise SystemExit('Check VAULT_KEY and ORIGIN')
    store = Storage(key, os.getenv('MEDIA_PATH', '.vokasena/media'),
                    os.environ['DATABASE_URL'], email_of({'email': os.environ['ADMIN_EMAIL']}))
    web.run_app(Relay(store, origin).app(), host='127.0.0.1', port=int(os.getenv('PORT', 8080)),
                access_log=None)
