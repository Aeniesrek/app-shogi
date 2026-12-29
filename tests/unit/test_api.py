"""ユニットテスト（クラウド不要）。配信サーバーと、ブラウザ側のコード（node があるとき）を確認する。"""

import re
import shutil
import subprocess
from pathlib import Path

import pytest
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


def test_always_revalidated():
    assert client.get("/app.js").headers["cache-control"] == "no-cache"


@pytest.mark.skipif(not shutil.which("node"), reason="node が無いため JavaScript のテストは実行しない")
def test_javascript():
    files = sorted(str(p) for p in (ROOT / "tests" / "js").glob("*.test.js"))
    res = subprocess.run(["node", "--test", *files], capture_output=True, text=True, encoding="utf-8")
    assert res.returncode == 0, res.stdout[-4000:]
