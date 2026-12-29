"""しょうぎ れんしゅう：強い手のヒントが出る、子ども向けの対 CPU 将棋。

対局・CPU の思考・記録はすべてブラウザ側（app/static/）で行い、サーバーは静的ファイルを配信するだけ。
app-hosting-kit の約束事 5章の要件:
  - GET /health は 200 を返す
  - データストアは使わない（app.yaml の storage.enabled は false）。対局と成績はブラウザの localStorage に保存する
"""

from __future__ import annotations

import mimetypes
import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles

APP_NAME = os.getenv("APP_NAME", "local")
APP_VERSION = os.getenv("APP_VERSION", "local")
STATIC = Path(__file__).parent / "static"

# Windows ではレジストリの設定次第で誤った Content-Type になるため、明示する
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("application/wasm", ".wasm")

app = FastAPI(title=APP_NAME)


@app.middleware("http")
async def set_headers(request: Request, call_next):
    """共通のヘッダー。
    Cache-Control … 更新後に古い JavaScript が混ざらないよう、毎回サーバーへ更新の有無を確認させる
    COOP / COEP   … やねうら王が使う SharedArrayBuffer を有効にする（localhost か HTTPS のときだけ有効になる）
    """
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-cache"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
    return response


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "app": APP_NAME, "version": APP_VERSION}


app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
