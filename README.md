# app-shogi（しょうぎ れんしゅう）

ブラウザで遊ぶ、子ども向けの対 CPU 将棋です。駒を選ぶと動ける場所が表示され、それぞれの手の強さが ◎○△× で分かります。
app-hosting-kit のテンプレートから生成しています。

- 対局・CPU の思考・ヒントの計算は、すべてブラウザ側（`app/static/`）で行う。外部のサービスや AI の API には接続しない
- おすすめ・点数・読み筋は、同梱した やねうら王（WebAssembly 版）で計算する。使えない環境では自作エンジンに切り替わる
- サーバー（FastAPI）は静的ファイルを配信するだけ。対局の途中経過と成績はブラウザの localStorage に保存する
- やねうら王は SharedArrayBuffer を使うため、`localhost` か HTTPS で、COOP / COEP ヘッダーが必要（`app/main.py` で付けている）

## 機能

| 機能 | 内容 |
|---|---|
| 動ける場所 | 駒・持ち駒を選ぶと合法手の移動先を表示。動かせない場所を選ぶと理由を表示（二歩・王手放置・打ち歩詰めなど） |
| 手の強さ | ◎ とてもいい（最大3つ）／○ いい／△ いまいち／× あぶない。◎の手がある駒は緑の枠、取られそうな駒は「！」 |
| おしえて | 強い手を3つまで、矢印・理由・その後の読み筋（最大4手）で表示 |
| 解説 | 戦法（四間飛車など7種）・囲い（美濃・やぐら・穴熊など10種）・手筋（割り打ちの銀・たれ歩・つめろなど）を盤面から見分けて説明 |
| 指す前の解説 | 移動先を選ぶと、その手の点数・意味・ねらい・受け・数手先の結果を表示し、確認してから指す（メニューで無効にできる） |
| 先を盤で見る | 読み筋を盤の上で1手ずつ再生する |
| 優勢グラフ | 勝ちやすさの移り変わり。解析中も更新し、さわるとその場面を再生する |
| ふりかえり | 指した手の評価と、× の理由を表示。「まった」は何回でも可 |
| CPU | 5段階（`app/static/levels.js`）。駒落ち4種類 |
| 終局の判定 | 詰み・千日手（連続王手は負け）・500手で引き分け。入玉宣言は未対応 |

## 解説文の決まり

- 名前（戦法・囲い・手筋）は、駒の配置と利きで条件を確かめて当てはまるときだけ出す
- 使う漢字は駒の名前と低学年で習うものだけにし、`{漢字|よみ}` でふりがなを付ける（`tests/js/strategy.test.js` で検査）

## ライセンス

GPL-3.0（`LICENSE`）。同梱している やねうら王 が GPL-3.0 のため、アプリ全体を同じ条件で配布する。
配信する JavaScript は圧縮・変換しない（配信物をそのままソースコードとして提供するため）。

## 構成

| パス | 内容 |
|---|---|
| `app/static/engine.js` | ルール（合法手の生成）と探索（反復深化・αβ・静止探索） |
| `app/static/advice.js` | 点数 → ◎○△× と説明文への変換 |
| `app/static/strategy.js` | 戦法・囲い・手筋の判定と解説文。囲いの定義は `engine.js` の `CASTLES` を評価と共用 |
| `app/static/story.js` | 読み筋を盤の上で進め、数手先の損得・成り・詰み・ねらいを文章にする |
| `app/static/brain.js` | 解析エンジンの窓口（やねうら王／自作エンジンの切り替え） |
| `app/static/vendor/yaneuraou/` | やねうら王（無改変・GPL-3.0） |
| `app/static/levels.js` | CPU の強さの定義 |
| `app/static/worker.js` | 自作エンジン用の Web Worker（CPU の思考と、代わりの解析） |
| `app/static/app.js` `index.html` `style.css` | 画面と対局の進行 |
| `app/main.py` | ローカル実行用。静的ファイルの配信と `/health` |
| `app.yaml` | app-hosting-kit のアプリ設定（配信するフォルダー・ヘッダー） |

インフラ定義（Terraform）はこのリポジトリには置きません。app-hosting-kit の静的アプリ型（S3 + CloudFront）を使います。

## ローカル実行

Windows は `play.bat` を実行するとブラウザで開きます。開発時は次のとおりです。

```bash
python -m venv .venv && . .venv/Scripts/activate   # Mac/Linux は .venv/bin/activate
pip install -r requirements-dev.txt
pytest && ruff check .                             # node があれば tests/js も実行する
uvicorn app.main:app --reload
BASE_URL=http://127.0.0.1:8000 pytest tests/e2e
```

## Android・Fire タブレット用アプリ

画面（`app/static/`）を WebView で表示し、おすすめの計算には同梱したネイティブのやねうら王を使います。
WebView は SharedArrayBuffer に対応せず、WebAssembly 版が動かないためです。

| パス | 内容 |
|---|---|
| `android/src/` | WebView の表示と、やねうら王（子プロセス）との USI の中継 |
| `android/build-engine.sh` | やねうら王のビルド（Web 版の npm パッケージと同じソース・評価関数。arm64-v8a / armeabi-v7a / x86_64） |
| `android/build-apk.sh` | APK の組み立てと署名 |
| `tests/android/` | エミュレーターでの動作確認 |

`main` に push すると、エミュレーターのテストに通ったものが Releases に公開されます（`.github/workflows/android.yml`）。
署名の鍵は Environment `android-release` の Secrets にあります。鍵を失うと、入れ済みのアプリを更新できなくなります。

## デプロイ・停止

- `develop` に push → CI／`main` に push → 本番デプロイ（ファイルの配置・キャッシュの無効化・E2E テスト・失敗時ロールバック）
- 公開の停止：Actions → Destroy (prod)。再開は Deploy (prod)。**URL は変わらない** ため、ブラウザに保存した成績と対局の続きも残る
- やねうら王が HTTPS と COOP / COEP ヘッダーを必要とするため、ヘッダーは `app.yaml` の `static.headers` で指定している
- 課金は配信量と保存量に対してのみ発生する。時間課金はない
