"""Test-only loopback relay for the emulator. Never sends real email."""
from tempfile import TemporaryDirectory
import secrets
import logging
from aiohttp import web
from server import Relay
from storage import Storage

logging.basicConfig(level=logging.INFO)
with TemporaryDirectory() as tmp:
    store = Storage(secrets.token_bytes(32),tmp,tmp+'/test.db','admin@example.org',test=True)
    relay = Relay(store, 'http://localhost:8080', lambda address, code: None)
    web.run_app(relay.app(),host='127.0.0.1',port=8080)
