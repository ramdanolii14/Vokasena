"""Run with PYTHONPATH=. python tests/browser.py. No live mail is sent."""
import asyncio
import os
import secrets

from tempfile import TemporaryDirectory

from aiohttp import web
from playwright.async_api import async_playwright, expect
from storage import Storage
from server import Relay


async def test(tmp):
    dsn = os.getenv("TEST_DATABASE_URL")
    user = secrets.token_hex(4) + '@example.org'
    bob, alice = 'bob'+user, 'alice'+user
    db = Storage(secrets.token_bytes(32), tmp+'/media', dsn or tmp+'/unit.db', alice, test=not dsn)
    codes = {}
    origin = 'http://localhost:18872'
    relay = Relay(db, origin, codes.__setitem__)
    runner = web.AppRunner(relay.app())
    await runner.setup()
    await web.TCPSite(runner, '127.0.0.1', 18872).start()
    errors = []
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(executable_path=os.getenv('CHROMIUM') or None,
                args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
            async def login(email, width):
                pg = await browser.new_page(viewport={'width':width, 'height':800})
                pg.set_default_timeout(8000)
                pg.on('pageerror',lambda e: (print('Page error',e),errors.append(str(e))))
                pg.on('console',lambda msg: print(msg.text[:200]) if msg.type=='error' else None)
                await pg.goto(origin)
                await pg.wait_for_selector("body[data-ready]")
                await pg.wait_for_selector('#submit')
                if os.getenv('UI_CAPTURE'):
                    await pg.screenshot(path='/tmp/login'+str(width)+'.png')
                await pg.fill('#email',email)
                await pg.click('#submit')
                await pg.wait_for_selector('#otp')
                await pg.fill('#otp',codes[email])
                await pg.click('#submit')
                await pg.wait_for_selector('main')
                return pg
            a = await login(alice,1150)
            b = await login(bob,390)
            print("Login OK")
            await a.click('#new')
            await a.fill('#content input',bob)
            await a.click('#content .primary')
            await a.fill('#message','Halo, pesan pertama')
            await a.click('#send')
            await b.wait_for_selector('#list .badge')
            await a.wait_for_selector('[title="Terkirim"]')
            await b.click('#list .item')
            await b.locator('#thread').get_by_text('Halo, pesan pertama',exact=True).wait_for()
            await a.wait_for_selector('[title="Dibaca"]')
            await b.fill('#message','Terdengar jelas!')
            await b.press('#message','Enter')
            await a.locator('#thread').get_by_text('Terdengar jelas!',exact=True).wait_for()
            print("Delivery + read OK")
            await a.click('#attach')
            await a.get_by_text('Polling',exact=True).click()
            await a.fill('#content input','Kapan berangkat?')
            await a.fill('#content textarea','Siang\nSore')
            await a.click('#content .primary')
            await b.get_by_text('Siang · 0').click()
            await a.get_by_text('Siang · 1').wait_for()
            print('Poll OK')
            blob = secrets.token_bytes(1048629)
            await a.click('#attach')
            async with a.expect_file_chooser() as chooser:
                await a.get_by_text('Dokumen',exact=True).click()
            await (await chooser.value).set_files(dict(name='uji.bin',mimeType='application/octet-stream',buffer=blob))
            await a.click('#content .primary')
            await b.click("#thread .receive")
            await b.wait_for_selector('#thread a[download]')
            data = await b.locator('#thread a[download]').evaluate("""async a=>{
              const r=await fetch(a.href,{headers:{Range:'bytes=1048569-1048581'}})
              return [r.status,...new Uint8Array(await r.arrayBuffer())]
            }""")
            assert data == [206,*blob[1048569:1048582]], data[:30]
            assert not list(db.path.iterdir())
            print('Encrypted upload + range read + deletion OK')
            if os.getenv('UI_CAPTURE'):
                await a.screenshot(path='/tmp/desktop.png')
                await b.screenshot(path='/tmp/mobile.png')
            await b.reload()
            await b.click('#list .item')
            await b.locator('#thread').get_by_text('Halo, pesan pertama',exact=True).wait_for()
            await a.click('#video')
            await b.click('#answer',timeout=16000)
            await expect(a.locator('#phase')).to_have_text('Terhubung',timeout=20000)
            await a.click('#hang')
            await b.wait_for_selector('#call',state='hidden')
            print('Video call OK')
            await b.click('#person')
            await b.click('#content .primary')
            await a.click('#mic')
            await a.wait_for_selector('#mic.recording')
            await a.wait_for_timeout(1250)
            await a.click('#mic')
            await a.click('#content .primary')
            await b.wait_for_selector('#thread audio')
            await a.context.set_geolocation({'latitude':0.53, 'longitude':123.06})
            await a.context.grant_permissions(['geolocation'])
            await a.click('#attach')
            await a.get_by_text('Lokasi', exact=True).click()
            await a.click('#content .primary')
            await b.wait_for_selector('#thread a[href*="openstreetmap"]')
            await a.click('#attach')
            async with a.expect_file_chooser() as picker:
                await a.get_by_text('Stiker', exact=True).click()
            png = await a.locator('#person').screenshot()
            await (await picker.value).set_files(dict(name='custom.png',mimeType='image/png',buffer=png))
            await a.click('#content .primary')
            await b.wait_for_selector('#thread img.sticker')
            print('Voice note, location and sticker OK')
            await a.click('[data-tab="snap"]')
            await a.click('#new')
            await a.fill('#content textarea','Sore di pantai')
            await a.check('#content input[type=checkbox]')
            await a.click('#content .primary')
            await b.click('#back')
            await b.click('[data-tab="snap"]')
            await b.click('#list .item')
            await b.locator('.snap').get_by_text('Sore di pantai').wait_for()
            print('VSnap OK')
            await a.click('[data-tab="admin"]')
            await expect(a.locator('.stats strong').first).to_have_text('2')
            await a.locator('#list .item').filter(has_text=bob).click()
            await a.select_option('#content select','-1')
            await a.click('#content .primary')
            await expect(b.locator('#hint')).to_contain_text('diblokir')
            assert await b.evaluate("""async ()=> (await fetch('/api/send',{
              method:'POST',headers:{'content-type':'application/json'},
              body:JSON.stringify({to:'1'.repeat(32),id:'2'.repeat(32),kind:0,box:'A'.repeat(60)})
            })).status""")==403
            assert not errors, errors
            print('Live ban + denial OK')
            await browser.close()
    finally:
        await runner.cleanup()


if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        asyncio.run(test(tmp))
