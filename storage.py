"""Short transactions. A locked account serializes sends, bans and quota checks."""
import os
import time
import hmac
import base64
import secrets
import json
from pathlib import Path
from contextlib import contextmanager

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.asymmetric.ec import EllipticCurvePublicKey, SECP256R1

ROOT = Path(__file__).resolve().parent
CHUNK = 1024 * 1024
MAX_FILE = 4_000_000_000
DAY = 86400
LIFETIME = [7 * DAY, DAY, 60]
PERMANENT = 2**53 - 1


class Error(Exception):
    def __init__(self, status, reason):
        self.status, self.reason = status, reason


def check(ok, reason="Data tidak valid", status=400):
    if not ok:
        raise Error(status, reason)


def uid(s):
    check(isinstance(s, str) and len(s) == 32)
    b = bytes.fromhex(s)
    check(b.hex() == s)
    return b


def parts(size):
    return (size + CHUNK - 1) // CHUNK


def part_size(size, index):
    check(type(index) is int and 0 <= index < parts(size))
    return min(CHUNK, size - index * CHUNK) + 28


def now():
    return int(time.time())


class Query:
    def __init__(self, cursor, test):
        self.cur, self.test = cursor, test

    def run(self, sql, *args):
        if self.test:
            sql = sql.replace('%s', '?').replace(' FOR UPDATE', '')
        self.cur.execute(sql, args)
        return self

    def rows(self):
        keys = [c[0] for c in self.cur.description]
        return [dict(zip(keys, (bytes(v) if isinstance(v, memoryview) else v for v in row)))
                for row in self.cur.fetchall()]

    def one(self):
        return next(iter(self.rows()), None)


class Storage:
    def __init__(self, key, path, dsn, admin, *, test=False):
        self.path = Path(path)
        self.path.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.test, self.dsn = test, dsn
        self.aead = AESGCM(hmac.digest(key, b"vault-v1", "sha256"))
        self.index_key = hmac.digest(key, b"lookup-v1", "sha256")
        self.admin = self.tag("email", admin.strip().lower())
        self.limit = int(os.getenv("STORAGE_BYTES", 100_000_000_000))
        if not test:
            from psycopg2.pool import ThreadedConnectionPool
            self.pool = ThreadedConnectionPool(2, 16, dsn, connect_timeout=5,
                                              options="-c statement_timeout=8000")
        schema = (ROOT / 'schema.sql').read_text()
        with self.transaction() as q:
            if test:
                schema = schema.replace('BIGSERIAL PRIMARY KEY', 'INTEGER PRIMARY KEY AUTOINCREMENT')
            for statement in schema.split(';'):
                if statement.strip():
                    q.run(statement)

    @contextmanager
    def transaction(self):
        if self.test:
            import sqlite3
            db = sqlite3.connect(self.dsn, timeout=10)
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE")
        else:
            db = self.pool.getconn()
        try:
            with db:
                with_cursor = db.cursor()
                try:
                    yield Query(with_cursor, self.test)
                finally:
                    with_cursor.close()
        finally:
            if self.test:
                db.close()
            else:
                self.pool.putconn(db)

    def tag(self, purpose, value):
        return hmac.digest(self.index_key, (purpose + "\0" + value).encode(), 'sha256')

    def wrap(self, obj, aad):
        iv = secrets.token_bytes(12)
        return iv + self.aead.encrypt(iv, json.dumps(obj).encode(), aad)

    def unwrap(self, blob, aad):
        return json.loads(self.aead.decrypt(blob[:12], blob[12:], aad))

    def challenge(self, email):
        idx = self.tag('email', email)
        code = f"{secrets.randbelow(100_000_000):08d}"
        with self.transaction() as q:
            q.run("""INSERT INTO challenges (lookup,proof,expires) VALUES (%s,%s,%s)
                     ON CONFLICT (lookup) DO UPDATE SET proof=excluded.proof,
                     expires=excluded.expires, attempts=0 WHERE challenges.expires<=%s
                     RETURNING lookup""", idx, self.tag('otp', email + ':' + code),
                  now() + 300, now() + 240)
            check(q.one(), 'Tunggu satu menit sebelum meminta kode lagi', 429)
        return code

    def profile(self, a):
        return dict(self.unwrap(a['profile'], a['id']), id=a['id'].hex())

    def login(self, email, code, public):
        idx = self.tag('email', email)
        check(isinstance(public, str) and len(public) == 88)
        raw = base64.b64decode(public, validate=True)
        EllipticCurvePublicKey.from_encoded_point(SECP256R1(), raw)
        check(len(raw) == 65 and base64.b64encode(raw).decode() == public)
        with self.transaction() as q:
            c = q.run("""UPDATE challenges SET attempts=attempts+1
                         WHERE lookup=%s AND expires>%s AND attempts<5 RETURNING proof""",
                      idx, now()).one()
            if not c or not hmac.compare_digest(c['proof'], self.tag('otp', email + ':' + code)):
                return None  # Commit the failed attempt.
            q.run('DELETE FROM challenges WHERE lookup=%s', idx)
            a = q.run("SELECT * FROM accounts WHERE lookup=%s FOR UPDATE", idx).one()
            if not a:
                ident = secrets.token_bytes(16)
                data = dict(email=email, public=public, name=email.split('@')[0], photo='')
                a = q.run("""INSERT INTO accounts (id,lookup,profile) VALUES (%s,%s,%s)
                             RETURNING *""", ident, idx, self.wrap(data, ident)).one()
            check(a['banned'] <= now(), 'Akun diblokir', 403)
            check(self.profile(a)['public'] == public,
                  'Gunakan perangkat asal. Kunci perangkat ini berbeda.', 409)
            token = secrets.token_urlsafe(32)
            q.run("UPDATE accounts SET token=%s,valid_until=%s WHERE id=%s",
                  self.tag('session', token), now() + 30 * DAY, a['id'])
            return token, a['id'].hex()

    def actor(self, q, token, lock=False):
        a = q.run("SELECT * FROM accounts WHERE token=%s AND valid_until>%s" +
                  (" FOR UPDATE" if lock else ""), self.tag('session', token), now()).one()
        check(a, 'Silakan masuk kembali', 401)
        check(a['banned'] <= now(), 'Akun diblokir', 403)
        return a

    def who(self, token):
        with self.transaction() as q:
            a = self.actor(q, token)
            return dict(self.profile(a), admin=a['lookup'] == self.admin)

    def lookup(self, token, data):
        with self.transaction() as q:
            self.actor(q, token)
            if 'email' in data:
                a = q.run("SELECT * FROM accounts WHERE lookup=%s",
                          self.tag('email', data['email'].strip().lower())).one()
            else:
                a = q.run("SELECT * FROM accounts WHERE id=%s", uid(data['id'])).one()
            check(a, 'Kontak belum terdaftar', 404)
            return self.profile(a)

    def edit(self, token, name, photo):
        check(0 < len(name) <= 60 and len(photo) <= 1024)
        check(not photo or photo.startswith('https://'), 'Pakai tautan HTTPS')
        with self.transaction() as q:
            a = self.actor(q, token, True)
            p = dict(self.profile(a), name=name, photo=photo)
            q.run('UPDATE accounts SET profile=%s WHERE id=%s', self.wrap(p, a['id']), a['id'])
            return p

    def logout(self, token):
        with self.transaction() as q:
            q.run('UPDATE accounts SET token=NULL WHERE token=%s', self.tag('session', token))
        return {}

    def pair(self, q, token, target):
        me = self.actor(q, token)['id']
        check(me != target)
        rows = q.run("SELECT id FROM accounts WHERE id IN (%s,%s) ORDER BY id FOR UPDATE",
                     me, target).rows()
        check(len(rows) == 2, 'Kontak tidak ada', 404)
        return self.actor(q, token)['id']

    def allocate(self, token, data):
        import shutil
        size, target = data['size'], uid(data['to'])
        check(type(size) is int and 1 <= size <= MAX_FILE, 'Batas berkas 4 GB', 413)
        with self.transaction() as q:
            me = self.pair(q, token, target)
            if not self.test:
                q.run("SELECT pg_advisory_xact_lock(8245061)")
            for where, args, cap, count in [
                ("owner_id=%s", (me,), 8_000_000_000, 64),
                ("target=%s", (target,), 12_000_000_000, 128),
                ("TRUE", (), self.limit, 100000)
            ]:
                used = q.run(f"SELECT COALESCE(SUM(size),0) AS n,COUNT(*) AS c FROM uploads WHERE {where}",
                             *args).one()
                check(used['n'] + size <= cap and used['c'] < count, 'Kuota media penuh', 429)
            # Count outstanding reservations as well as existing files on disk.
            reserved = q.run(
                '''SELECT COALESCE(SUM(size + ((size+1048575)/1048576)*28
                          - CAST(parts AS BIGINT)*1048604),0) AS pending
                   FROM uploads WHERE sealed=0 AND CAST(parts AS BIGINT)*1048576<size'''
            ).one()['pending']
            required = int(reserved) + size + parts(size)*28 + 268435456
            check(shutil.disk_usage(self.path).free >= required, 'Ruang server terbatas', 507)
            mid = secrets.token_bytes(16)
            q.run("""INSERT INTO uploads(id,owner_id,target,size,expires)
                     VALUES (%s,%s,%s,%s,%s)""", mid, me, target, size, now() + 7200)
            return dict(id=mid.hex())

    def chunk(self, token, mid, index, body=None):
        with self.transaction() as q:
            write = body is not None
            me = self.actor(q, token, write)['id']
            u = q.run("SELECT * FROM uploads WHERE id=%s AND expires>%s FOR UPDATE",
                      mid, now()).one()
            check(u, 'Media tidak tersedia', 404)
            length = part_size(u['size'], index)
            file = self.path / mid.hex()
            if write:
                check(me == u['owner_id'] and not u['sealed'], 'Akses ditolak', 403)
                check(index == u['parts'] and len(body) == length, 'Potongan tidak cocok', 409)
                with file.open('r+b' if file.exists() else 'w+b') as f:
                    f.seek(index * (CHUNK + 28))
                    f.write(body)
                q.run('UPDATE uploads SET parts=parts+1 WHERE id=%s', mid)
                q.run('UPDATE accounts SET traffic=traffic+%s WHERE id=%s', length, me)
                return {}
            check(me == u['target'] and u['sealed'], 'Akses ditolak', 403)
            with file.open('rb') as f:
                f.seek(index * (CHUNK + 28))
                return f.read(length)

    def send(self, token, d):
        target, eid, kind = uid(d['to']), uid(d['id']), d['kind']
        check(type(kind) is int and 0 <= kind < 3)
        media = uid(d['media']) if d.get('media') else None
        check(not media or kind != 2)
        blob = base64.b64decode(d['box'], validate=True)
        check(28 <= len(blob) <= 49152)
        with self.transaction() as q:
            me = self.pair(q, token, target)
            old = q.run('SELECT * FROM envelopes WHERE id=%s', eid).one()
            if old:
                check(old['sender'] == me and old['target'] == target, 'Konflik ID', 409)
                return dict(seq=old['seq'], created=old['created'])
            check(q.run("SELECT COUNT(*) AS n FROM envelopes WHERE target=%s AND state<2",
                        target).one()['n'] < 5000, 'Kotak masuk penuh', 429)
            created = now()
            expires = created + LIFETIME[kind]
            if media:
                ok = q.run("""UPDATE uploads SET sealed=1,expires=%s WHERE id=%s
                              AND owner_id=%s AND target=%s AND sealed=0 AND expires>%s
                              AND parts=(size+1048575)/1048576 RETURNING id""",
                           expires, media, me, target, created).one()
                check(ok, 'Unggahan belum lengkap', 409)
            row = q.run("""INSERT INTO envelopes (id,sender,target,payload,media,kind,created,expires)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING seq,created""",
                        eid, me, target, self.wrap(d['box'], eid + me + target), media,
                        kind, created, expires).one()
            q.run('UPDATE accounts SET sent=sent+1 WHERE id=%s', me)
            return row

    def sync(self, token, after):
        with self.transaction() as q:
            me = self.actor(q, token)['id']
            messages = q.run("""SELECT * FROM envelopes WHERE target=%s AND state=0
                                AND seq>%s AND expires>%s ORDER BY seq LIMIT 32""",
                             me, after, now()).rows()
            inbox = [dict(id=m['id'].hex(), seq=m['seq'], created=m['created'],
                          sender=m['sender'].hex(), kind=m['kind'],
                          media=m['media'].hex() if m['media'] else '',
                          box=self.unwrap(m['payload'], m['id'] + m['sender'] + me))
                     for m in messages]
            receipts = q.run("""SELECT id,state FROM envelopes WHERE sender=%s AND
                                notified<state AND expires>%s ORDER BY seq LIMIT 100""",
                             me, now()).rows()
            return dict(inbox=inbox, receipts=[[r['id'].hex(), r['state']] for r in receipts])

    def ack(self, token, data):
        ids, state = data['ids'], data['state']
        check(type(state) is int and state in (1, 2) and isinstance(ids, list) and 0 < len(ids) <= 100)
        peers = set()
        with self.transaction() as q:
            me = self.actor(q, token, True)['id']
            for eid in sorted(set(map(uid, ids))):
                if data.get('receipt'):
                    q.run("""UPDATE envelopes SET notified=%s WHERE sender=%s AND id=%s
                             AND notified<%s AND state>=%s""", state, me, eid, state, state)
                    continue
                row = q.run("""UPDATE envelopes SET state=%s,
                               payload=CASE WHEN %s=2 THEN NULL ELSE payload END
                               WHERE target=%s AND id=%s AND state<%s RETURNING sender,media""",
                            state, state, me, eid, state).one()
                if row:
                    peers.add(row['sender'].hex())
                    if row['media']:
                        self.drop_file(q, row['media'])
        return list(peers)

    def drop_file(self, q, mid):
        q.run("DELETE FROM uploads WHERE id=%s", mid)
        (self.path / mid.hex()).unlink(missing_ok=True)

    def cleanup(self):
        with self.transaction() as q:
            for row in q.run("SELECT id FROM uploads WHERE expires<=%s LIMIT 256 FOR UPDATE",
                             now()).rows():
                self.drop_file(q, row['id'])
            q.run('DELETE FROM envelopes WHERE expires<=%s', now())
            q.run('DELETE FROM challenges WHERE expires<=%s', now())

    def dashboard(self, token, offset):
        with self.transaction() as q:
            check(self.actor(q, token)['lookup'] == self.admin, 'Hanya admin', 403)
            rows = q.run("""SELECT a.*,
                            (SELECT COALESCE(SUM(size),0) FROM uploads WHERE owner_id=a.id) AS reserved
                            FROM accounts a ORDER BY traffic DESC,sent DESC,id LIMIT 51 OFFSET %s""",
                         offset).rows()
            totals = q.run('''SELECT COUNT(*) AS accounts,
                              COALESCE(SUM(sent),0) AS messages,
                              COALESCE(SUM(traffic),0) AS uploaded,
                              (SELECT COALESCE(SUM(size),0) FROM uploads) AS reserved
                              FROM accounts''').one()
            return dict(totals={key:int(value) for key,value in totals.items()},more=len(rows) > 50,
                        users=[dict(id=r['id'].hex(), email=self.profile(r)['email'],
                                    sent=r['sent'], traffic=r['traffic'], reserved=int(r['reserved']),
                                    banned=r['banned']) for r in rows[:50]])

    def ban(self, token, data):
        target, duration = uid(data['id']), data['seconds']
        check(type(duration) is int and duration in (-1, 0, 3600, DAY, 7 * DAY))
        until = PERMANENT if duration == -1 else now() + duration if duration else 0
        with self.transaction() as q:
            admin = self.actor(q, token)
            check(admin['lookup'] == self.admin and admin['id'] != target, 'Akses ditolak', 403)
            row = q.run("UPDATE accounts SET banned=%s WHERE id=%s RETURNING id",
                        until, target).one()
            check(row, 'Pengguna tidak ditemukan', 404)
            return dict(until=until)
