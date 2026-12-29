import base64
import os
import secrets
import tempfile
import unittest
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from storage import Storage, Error, CHUNK, MAX_FILE, parts, part_size, now
from concurrent.futures import ThreadPoolExecutor


def public():
    k = ec.generate_private_key(ec.SECP256R1())
    return base64.b64encode(k.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)).decode()


class RelayTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        dsn = os.getenv('TEST_DATABASE_URL')
        self.suffix = secrets.token_hex(6) + '@example.org'
        self.db = Storage(secrets.token_bytes(32), temp.name, dsn or temp.name + '/unit.db',
                          'admin' + self.suffix, test=not dsn)
        if dsn:
            self.addCleanup(self.db.pool.closeall)
        self.a, self.b, self.c = [self.login(n) for n in ['alice', 'bob', 'admin']]
        self.target = self.db.who(self.b)['id']

    def login(self, name):
        email = name + self.suffix
        return self.db.login(email, self.db.challenge(email), public())[0]

    def message(self, **opts):
        return dict(to=self.target, id=secrets.token_hex(16), kind=0,
                    box=base64.b64encode(secrets.token_bytes(100)).decode(), **opts)

    def test_concurrent_order_and_replay(self):
        msgs = [self.message() for i in range(16)]
        with ThreadPoolExecutor(8) as pool:
            sent = list(pool.map(lambda m: self.db.send(self.a, m), msgs))
        self.assertEqual(self.db.send(self.a, msgs[0]), sent[0])
        inbox = self.db.sync(self.b, 0)['inbox']
        self.assertEqual([m['seq'] for m in inbox], sorted(s['seq'] for s in sent))
        self.assertEqual(len(set(m['id'] for m in inbox)), 16)

    def test_permissions_receipts_and_purge(self):
        m = self.message()
        self.db.send(self.a, m)
        ack = dict(ids=[m['id']], state=2)
        self.db.ack(self.c, ack)
        self.assertEqual(len(self.db.sync(self.b, 0)['inbox']), 1)
        self.db.ack(self.b, ack)
        self.db.ack(self.b, dict(ack, state=1))
        self.assertEqual(self.db.sync(self.a, 0)['receipts'], [[m['id'], 2]])
        self.db.ack(self.a, dict(ack, receipt=True))
        self.assertFalse(self.db.sync(self.a, 0)['receipts'])
        with self.db.transaction() as q:
            row = q.run('SELECT payload FROM envelopes WHERE id=%s', bytes.fromhex(m['id'])).one()
            self.assertIsNone(row['payload'])
            a = q.run('SELECT * FROM accounts WHERE id=%s', bytes.fromhex(self.target)).one()
            self.assertNotIn(self.suffix.encode(), a['profile'])
            self.assertNotIn(self.b.encode(), a['token'])

    def test_grants_and_ban(self):
        ban = dict(id=self.db.who(self.a)['id'], seconds=-1)
        self.assertRaises(Error, self.db.ban, self.b, ban)
        self.assertRaises(Error, self.db.dashboard, self.b, 0)
        for duration in [3600, -1]:
            self.db.ban(self.c, dict(ban, seconds=duration))
            self.assertRaises(Error, self.db.send, self.a, self.message())
            self.assertRaises(Error, self.db.allocate, self.a, dict(to=self.target, size=10))
            self.db.ban(self.c, dict(ban, seconds=0))
            self.db.send(self.a, self.message())

    def test_media(self):
        for n in [0, -1, MAX_FILE+1, 10**17, True]:
            self.assertRaises(Error, self.db.allocate, self.a, dict(to=self.target, size=n))
        self.assertEqual((parts(MAX_FILE)-1)*CHUNK+part_size(MAX_FILE, parts(MAX_FILE)-1)-28, MAX_FILE)
        media = self.db.allocate(self.a, dict(to=self.target, size=CHUNK+9))['id']
        mid = bytes.fromhex(media)
        m = self.message(media=media)
        self.assertRaises(Error, self.db.send, self.a, m)
        self.assertRaises(Error, self.db.chunk, self.a, mid, 1, bytes(37))
        self.assertRaises(Error, self.db.chunk, self.a, mid, 0, bytes(CHUNK+29))
        self.db.chunk(self.a, mid, 0, bytes(CHUNK+28))
        self.db.chunk(self.a, mid, 1, bytes(37))
        self.db.send(self.a, m)
        self.assertRaises(Error, self.db.chunk, self.c, mid, 0)
        self.assertEqual(self.db.chunk(self.b, mid, 1), bytes(37))
        self.db.ack(self.b, dict(ids=[m['id']], state=1))
        self.assertFalse((self.db.path / media).exists())
        self.assertRaises(Error, self.db.chunk, self.b, mid, 0)

    def test_otp(self):
        email = 'test' + self.suffix
        code = self.db.challenge(email)
        key = public()
        for _ in range(5):
            self.assertIsNone(self.db.login(email, 'bad', key))
        self.assertIsNone(self.db.login(email, code, key))

    def test_expiry(self):
        msg = dict(self.message(), kind=1)
        result = self.db.send(self.a, msg)
        with self.db.transaction() as q:
            expiry = q.run("SELECT expires FROM envelopes WHERE seq=%s", result['seq']).one()
            self.assertEqual(expiry['expires'], result['created']+86400)
            q.run("UPDATE envelopes SET expires=%s WHERE seq=%s", now()-1, result['seq'])
        self.db.cleanup()
        self.assertFalse(self.db.sync(self.b, 0)['inbox'])

    def test_disk_reservations(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        with patch('shutil.disk_usage',return_value=SimpleNamespace(free=268435456+1500)):
            self.db.allocate(self.a,dict(to=self.target,size=1000))
            with self.assertRaises(Error) as exc:
                self.db.allocate(self.a,dict(to=self.target,size=1000))
            self.assertEqual(exc.exception.status,507)
