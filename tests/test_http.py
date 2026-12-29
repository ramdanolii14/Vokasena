import io
import secrets
import tempfile
import os
import unittest
from aiohttp import CookieJar
from aiohttp.test_utils import TestServer, TestClient
from server import Relay
from storage import Storage, CHUNK
from test_relay import public


class ApiTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        dsn = os.getenv("TEST_DATABASE_URL")
        self.email = secrets.token_hex(8)+'@example.org'
        self.origin = "http://localhost:8080"
        self.headers = {"Origin": self.origin}
        self.codes = {}
        store = Storage(secrets.token_bytes(32), directory.name,
                        dsn or directory.name+'/unit.db', self.email, test=not dsn)
        self.relay = Relay(store, self.origin, self.codes.__setitem__)
        self.client = TestClient(TestServer(self.relay.app()), cookie_jar=CookieJar(unsafe=True))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)

    async def post(self, op, **args):
        return await self.client.post('/api/'+op, json=args, headers=self.headers)

    async def test_auth_socket(self):
        r = await self.client.get('/')
        self.assertEqual(r.status, 200)
        self.assertIn('Vokasena',await r.text())
        r = await self.client.post('/api/code',json={'email':self.email})
        self.assertEqual(r.status, 403)
        r = await self.post('code', email=self.email)
        self.assertEqual(r.status, 200)
        pub = public()
        r = await self.post('login', email=self.email, code=self.codes[self.email], public=pub)
        self.assertEqual(r.status,200)
        r = await self.post('me')
        self.assertTrue((await r.json())['admin'])
        ws = await self.client.ws_connect('/live', origin=self.origin)
        self.assertEqual(await ws.receive_str(), 'sync')
        await ws.close()
        r = await self.post('logout')
        self.assertEqual((await self.post('me')).status,401)

    async def test_size_header(self):
        path='/api/media/'+'a'*32+'/0'
        r=await self.client.put(path, data=io.BytesIO(bytes(CHUNK+29)), headers=self.headers)
        self.assertEqual(r.status,413)
        r=await self.client.put(path, data=bytes(100), headers={**self.headers,'Content-Encoding':'gzip'})
        self.assertEqual(r.status,413)
        r=await self.client.put(path, data=bytes(100), headers=self.headers)
        self.assertEqual(r.status,401)
