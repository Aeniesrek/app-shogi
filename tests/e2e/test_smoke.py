"""E2E テスト（デプロイワークフローの手順4）。BASE_URL のアプリに実際にリクエストする。

  BASE_URL=http://127.0.0.1:8000 pytest tests/e2e
"""

import os

import httpx
import pytest

BASE_URL = os.getenv("BASE_URL", "").rstrip("/")
pytestmark = pytest.mark.skipif(not BASE_URL, reason="BASE_URL が未設定のため実環境のテストは実行しない")


def test_health():
    res = httpx.get(f"{BASE_URL}/health", timeout=10)
    assert res.status_code == 200 and res.json()["status"] == "ok"


SCRIPTS = [
    f"{name}.js"
    for name in ("compat", "engine", "strategy", "advice", "story", "levels", "brain", "worker", "app")
]


@pytest.mark.parametrize("path", ["", *SCRIPTS, "vendor/yaneuraou/yaneuraou.k-p.wasm"])
def test_static_files(path):
    assert httpx.get(f"{BASE_URL}/{path}", timeout=10).status_code == 200


def test_engine_headers():
    # やねうら王（SharedArrayBuffer）に必要なヘッダー。欠けると弱い自作エンジンに切り替わる
    headers = httpx.get(f"{BASE_URL}/", timeout=10).headers
    assert headers["cross-origin-opener-policy"] == "same-origin"
    assert headers["cross-origin-embedder-policy"] == "require-corp"
