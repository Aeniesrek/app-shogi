"""Android アプリの動作確認。接続中の端末（エミュレーター）の WebView を DevTools プロトコルで操作する。

使い方: python tests/android/smoke.py <デバッグ版.apk> <画像の出力先>   （要: adb、websocket-client）
"""

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import websocket

PKG = "io.github.aeniesrek.shogi"
PORT = 9222


def adb(*args: str, check: bool = True) -> str:
    res = subprocess.run(["adb", *args], capture_output=True, text=True, encoding="utf-8")
    if check and res.returncode:
        sys.exit(f"adb {' '.join(args)}: {res.stdout}{res.stderr}")
    return res.stdout.strip()


def wait(what: str, fn, timeout: float = 60):
    end = time.time() + timeout
    while time.time() < end:
        value = fn()
        if value:
            return value
        time.sleep(0.3)
    sys.exit(f"時間切れ: {what}")


class Page:
    def __init__(self):
        pid = wait("アプリの起動", lambda: adb("shell", "pidof", PKG, check=False))
        sock = f"webview_devtools_remote_{pid}"
        wait("WebView", lambda: sock in adb("shell", "cat", "/proc/net/unix"))
        adb("forward", f"tcp:{PORT}", f"localabstract:{sock}")

        def target():
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json") as res:
                pages = [t for t in json.load(res) if t["type"] == "page" and "index.html" in t["url"]]
            return pages and pages[0]

        url = wait("画面", target)["webSocketDebuggerUrl"]
        self.ws = websocket.create_connection(url, timeout=30, suppress_origin=True)
        self.id = 0
        # 読み込み前の空ページも complete になるため、要素の有無も確かめる
        loaded = "document.readyState === 'complete' && !!document.querySelector('#old')"
        wait("画面の読み込み", lambda: self.js(loaded))

    def js(self, code: str):
        self.id += 1
        params = {"expression": code, "returnByValue": True, "userGesture": True}
        self.ws.send(json.dumps({"id": self.id, "method": "Runtime.evaluate", "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.id:
                if "exceptionDetails" in msg["result"]:
                    sys.exit(f"JavaScript のエラー: {code}\n{msg['result']['exceptionDetails']}")
                return msg["result"]["result"].get("value")


def shot(out: Path, name: str) -> None:
    png = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, check=True).stdout
    (out / f"{name}.png").write_bytes(png)


def main() -> None:
    apk, out = sys.argv[1], Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    adb("install", "-r", apk)
    adb("logcat", "-c")
    adb("shell", "am", "start", "-W", "-n", f"{PKG}/.MainActivity")
    page = Page()
    print("WebView:", page.js("navigator.userAgent.match(/Chrome\\/[0-9.]+/)[0]"))

    if page.js("!document.querySelector('#old').hidden"):
        time.sleep(2)
        shot(out, "1_old")
        print("WebView が古いため、案内の表示だけを確認")
        return

    engine = wait("エンジンの準備", lambda: page.js("document.querySelector('#engine').textContent"))
    print(engine)
    assert "つよい エンジン" in engine and "うごきません" not in engine, "ネイティブのやねうら王が使われていない"
    time.sleep(2)  # 最初の描画を待つ
    shot(out, "1_start")

    page.js("document.querySelector('#levels label:last-of-type').click()")
    page.js("document.querySelector('#form-start button[value=start]').click()")
    ready = "(b => !b.disabled && b.textContent === 'おしえて')(document.querySelector('#btn-hint'))"
    for ply in range(5):
        began = time.time()
        wait("おすすめ", lambda: page.js(ready))
        print(f"{ply + 1}手目 おすすめまで {time.time() - began:.1f} 秒")
        page.js("document.querySelector('#btn-hint').click()")
        tip = page.js("document.querySelector('#tips li').innerText.replace(/\\s+/g, ' ')")
        print("  ", tip[:90])
        if ply == 4:
            shot(out, "2_hint")
        page.js("document.querySelector('#tips button.primary').click()")

    # いったん終了して起動し直しても、対局の続きから再開すること
    wait("次の番", lambda: page.js(ready))
    cells = "[...document.querySelectorAll('#board .cell')]"
    label = f"{cells}.map((c) => c.getAttribute('aria-label').split('、')[0]).join()"
    before = page.js(label)
    adb("shell", "am", "force-stop", PKG)
    adb("shell", "am", "start", "-W", "-n", f"{PKG}/.MainActivity")
    page = Page()
    wait("再開後の番", lambda: page.js(ready))
    assert page.js(label) == before, "再開した盤面が違う"
    print("再開 OK")

    # 横向きでも表示が崩れないこと
    adb("shell", "settings", "put", "system", "accelerometer_rotation", "0")
    adb("shell", "settings", "put", "system", "user_rotation", "1")
    time.sleep(3)
    shot(out, "3_rotated")
    overflow = "(s => [...s.children].some((e) => e.getBoundingClientRect().right > innerWidth))"
    assert not page.js(f"{overflow}(document.querySelector('.side'))"), "横にはみ出している"

    # エンジンが落ちても、読み込み直して復帰すること
    adb("shell", "su", "0", "killall", "-9", "libyaneuraou.so")
    time.sleep(5)
    page = Page()
    wait("復帰", lambda: page.js(ready))
    print("エンジン異常終了からの復帰 OK")


if __name__ == "__main__":
    main()
