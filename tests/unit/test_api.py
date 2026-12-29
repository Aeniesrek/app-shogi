"""ユニットテスト（クラウド不要）。配信サーバーと、ブラウザ側のコード（node があるとき）を確認する。"""

import re
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient

from app.main import app

ROOT = Path(__file__).parents[2]
client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200 and res.json()["status"] == "ok"


def test_index_and_all_referenced_files_are_served():
    html = client.get("/")
    assert html.status_code == 200 and "<title>しょうぎ れんしゅう</title>" in html.text
    files = re.findall(r'(?:src|href)="([^"]+)"', html.text) + ["worker.js"]
    assert len(files) >= 6
    for name in files:
        assert client.get(f"/{name}").status_code == 200, name


def test_headers():
    res = client.get("/app.js")
    assert res.headers["cache-control"] == "no-cache"
    # やねうら王（SharedArrayBuffer）に必要なヘッダー
    assert res.headers["cross-origin-opener-policy"] == "same-origin"
    assert res.headers["cross-origin-embedder-policy"] == "require-corp"
    # 本番（app.yaml）とローカル（app/main.py）で値が食い違っていないこと
    production = yaml.safe_load((ROOT / "app.yaml").read_text(encoding="utf-8"))["static"]["headers"]
    for name in ("Cross-Origin-Opener-Policy", "Cross-Origin-Embedder-Policy"):
        assert production[name] == res.headers[name]


@pytest.mark.parametrize("name", ["yaneuraou.k-p.js", "yaneuraou.k-p.worker.js", "yaneuraou.k-p.wasm", "LICENSE.md"])
def test_vendor_engine_is_served(name):
    res = client.get(f"/vendor/yaneuraou/{name}")
    assert res.status_code == 200
    if name.endswith(".wasm"):
        assert res.headers["content-type"] == "application/wasm" and res.content[:4] == b"\0asm"


@pytest.mark.skipif(not shutil.which("node"), reason="node が無いため JavaScript のテストは実行しない")
def test_javascript():
    files = sorted(str(p) for p in (ROOT / "tests" / "js").glob("*.test.js"))
    res = subprocess.run(["node", "--test", *files], capture_output=True, text=True, encoding="utf-8")
    assert res.returncode == 0, res.stdout[-4000:]
