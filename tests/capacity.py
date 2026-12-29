"""Local-only smoke test against a disposable PostgreSQL database.

Opens 20,000 authenticated idle sockets on loopback, then routes 1,000
synthetic envelopes. This does not measure WAN, TURN, SMTP or media capacity.
"""
import asyncio
import base64
import os
import secrets
import tempfile
import time

import aiohttp
from aiohttp import web
from psycopg2.extras import execute_values

from server import Relay, Limits
from storage import Storage, now

COUNT = 20000
ORIGIN = 'http://localhost:18873'


class LoopbackLimits(Limits):
    def hit(self, key, cap):
        # The whole fixture shares one IP, unlike 20,000 real devices.
        super().hit(key, 4 * COUNT if key == ('ip', '127.0.0.1') else cap)


async def run(path):
    assert os.environ.get('TEST_DATABASE_URL') == 'dbname=vokasena_capacity'
    db = Storage(secrets.token_bytes(32), path, os.environ['TEST_DATABASE_URL'], 'admin@example.org')
    users = [(secrets.token_bytes(16), secrets.token_urlsafe(32)) for _ in range(COUNT)]
    with db.transaction() as q:
        assert not q.run('SELECT id FROM accounts LIMIT 1').one(), 'Use an empty test database'
        execute_values(q.cur, "INSERT INTO accounts(id,lookup,profile,token,valid_until) VALUES %s", [
            (uid, db.tag('email',token), db.wrap({'name':'test'},uid), db.tag('session',token), now()+3600)
            for uid, token in users], page_size=500)
    relay = Relay(db, ORIGIN)
    relay.limits = LoopbackLimits()
    runner = web.AppRunner(relay.app(), access_log=None)
    await runner.setup()
    await web.TCPSite(runner, '127.0.0.1', 18873).start()
    try:
        async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=COUNT+128)) as session:
            sockets = []
            async def connect(user):
                ws = await session.ws_connect('http://127.0.0.1:18873/live', origin=ORIGIN,
                                              headers={'Cookie': 'vs='+user[1]})
                assert await ws.receive_str() == 'sync'
                sockets.append(ws)

            start = time.monotonic()
            for i in range(0, COUNT, 80):
                await asyncio.gather(*(connect(user) for user in users[i:i+80]))
            print('OPEN', len(relay.sockets), 'seconds', round(time.monotonic()-start, 2), flush=True)
            assert len(relay.sockets) == COUNT
            async def send(i):
                data = dict(to=users[i+1][0].hex(), id=secrets.token_hex(16), kind=0,
                            box=base64.b64encode(secrets.token_bytes(512)).decode())
                async with session.post('http://127.0.0.1:18873/api/send', json=data,
                                        headers={'Cookie':'vs='+users[i][1], 'Origin':ORIGIN}) as r:
                    assert r.status == 200, await r.text()
                    assert (await r.json())['seq'] > 0

            start = time.monotonic()
            for i in range(0, 1000, 40):
                await asyncio.gather(*(send(j) for j in range(i,i+40)))
            print('POST 1000 seconds', round(time.monotonic()-start, 2),
                  'sockets', len(relay.sockets), flush=True)
            assert len(relay.sockets) == COUNT
            for i in range(0, COUNT, 200):
                await asyncio.gather(*(ws.close() for ws in sockets[i:i+200]))
    finally:
        await runner.cleanup()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as path:
        asyncio.run(run(path))
