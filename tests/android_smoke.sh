#!/usr/bin/env bash
# Requires an isolated Android test emulator and an APK path.
set -eu
PYTHONPATH=. python3 tests/android_smoke.py > /tmp/vokasena-loopback.log 2>&1 &
relay=$!
trap 'kill "$relay" 2>/dev/null || true' EXIT
adb reverse tcp:8080 tcp:8080
adb install "$1"
adb shell am start -W -n id.vokasena.app/.MainActivity
sleep 3
python3 - <<'PY'
import re
import subprocess
import time
from xml.etree import ElementTree

def tap(label, click=True):
    for _ in range(10):
        subprocess.run(['adb','shell','uiautomator','dump','/sdcard/view.xml'],capture_output=True)
        raw=subprocess.check_output(['adb','exec-out','cat','/sdcard/view.xml'])
        tree=ElementTree.fromstring(raw)
        for node in tree.iter('node'):
            if label in [node.get('text'),node.get('content-desc')]:
                print('Android UI found',label)
                if click:
                    x,y,r,b=map(int,re.findall(r'\d+',node.get('bounds')))
                    subprocess.check_call(['adb','shell','input','tap',str((x+r)//2),str((y+b)//2)])
                return
        time.sleep(1)
    raise AssertionError(label+' missing from test device: '+str([n.get('text') for n in tree.iter('node')][:40]))

tap('Uji lewat USB')
tap('Lanjutkan')
tap('Kirim kode',False)
PY
for n in {1..15}; do if grep -q 'POST /api/me' /tmp/vokasena-loopback.log; then break; fi; sleep 1; done
grep 'POST /api/me' /tmp/vokasena-loopback.log
adb shell pidof id.vokasena.app
