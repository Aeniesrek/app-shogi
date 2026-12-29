# app-shogi（しょうぎ れんしゅう）

ブラウザで遊ぶ、子ども向けの対 CPU 将棋です。駒を選ぶと動ける場所が表示され、それぞれの手の強さが ◎○△× で分かります。
app-hosting-kit のテンプレートから生成しています。

- 対局・CPU の思考・ヒントの計算は、すべてブラウザ側（`app/static/`・素の JavaScript・外部ライブラリなし）で行う
- サーバー（FastAPI）は静的ファイルを配信するだけ。対局の途中経過と成績はブラウザの localStorage に保存する
- `app/static/` は相対パスだけで動くため、静的ホスティングにもそのまま置ける（HTTPS は必須ではない）

## 機能

| 機能 | 内容 |
|---|---|
| 動ける場所 | 駒・持ち駒を選ぶと合法手の移動先を表示。動かせない場所を選ぶと理由を表示（二歩・王手放置・打ち歩詰めなど） |
| 手の強さ | ◎ とてもいい（最大3つ）／○ いい／△ いまいち／× あぶない。◎の手がある駒は緑の枠、取られそうな駒は「！」 |
| おしえて | 強い手を3つまで、矢印・理由・その後の読み筋（最大4手）で表示 |
| 解説 | 戦法（四間飛車など7種）・囲い（美濃・やぐら・穴熊など10種）・手筋（割り打ちの銀・たれ歩・つめろなど）を盤面から見分けて説明 |
| ふりかえり | 指した手の評価と、× の理由を表示。「まった」は何回でも可 |
| CPU | 5段階（`app/static/levels.js`）。駒落ち4種類 |
| 終局の判定 | 詰み・千日手（連続王手は負け）・500手で引き分け。入玉宣言は未対応 |

## 解説文の決まり

- 名前（戦法・囲い・手筋）は、駒の配置と利きで条件を確かめて当てはまるときだけ出す
- 使う漢字は駒の名前と低学年で習うものだけにし、`{漢字|よみ}` でふりがなを付ける（`tests/js/strategy.test.js` で検査）

## 構成

| パス | 内容 |
|---|---|
| `app/static/engine.js` | ルール（合法手の生成）と探索（反復深化・αβ・静止探索） |
| `app/static/advice.js` | 点数 → ◎○△× と説明文への変換 |
| `app/static/strategy.js` | 戦法・囲い・手筋の判定と解説文。囲いの定義は `engine.js` の `CASTLES` を評価と共用 |
| `app/static/levels.js` | CPU の強さの定義 |
| `app/static/worker.js` | 思考用の Web Worker |
| `app/static/app.js` `index.html` `style.css` | 画面と対局の進行 |
| `app/main.py` | 静的ファイルの配信と `/health` |

インフラ定義（Terraform）はこのリポジトリには置きません。app-hosting-kit が `app.yaml` を読んで構成します。

## ローカル実行

Windows は `play.bat` を実行するとブラウザで開きます。開発時は次のとおりです。

```bash
python -m venv .venv && . .venv/Scripts/activate   # Mac/Linux は .venv/bin/activate
pip install -r requirements-dev.txt
pytest && ruff check .                             # node があれば tests/js も実行する
uvicorn app.main:app --reload
BASE_URL=http://127.0.0.1:8000 pytest tests/e2e
```

## デプロイ・destroy

- `develop` に push → CI／`main` に push → 本番デプロイ（**課金が発生する**）
- AWS では毎晩 0:00 JST に app-runtime が自動で destroy され、次回の起動で URL が変わる。localStorage は URL ごとに分かれるため、成績と対局の続きは引き継がれない
