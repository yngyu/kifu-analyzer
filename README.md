# 将棋棋譜解析 (Kifu Analyzer — つようら王11mini)

[やねうら王](https://github.com/yaneurao/YaneuraOu) + 軽量評価関数 [つようら王11mini](https://yaneurao.fanbox.cc/posts/12761272) で棋譜解析・リアルタイム検討ができる将棋解析アプリです。

pnpm workspace のモノレポ構成で、用途に応じて **2 つの実行モード** をビルド時に切り替えられます。

| デプロイ先 | モード (`VITE_ENGINE_MODE`) | エンジン実行場所 |
| :--- | :--- | :--- |
| **Cloudflare Pages** | `wasm`（デフォルト） | ブラウザ内 WebAssembly + Web Worker（完全クライアントサイド） |
| **Server** | `remote` | コンテナ内のネイティブやねうら王 + WebSocket (`/api/usi`) |

## パッケージ構成

```text
packages/
├── shared/   # USI パーサー・WebSocket プロトコル型定義
├── web/      # React + Vite フロントエンド (WASM / Remote 両対応)
└── server/   # Node.js 静的配信 + WebSocket USI サーバー (ネイティブやねうら王)
```

## 主な機能

- **棋譜読み込み・閲覧**
  - `.kif` / `.kifu` / `.ki2` / `.csa` / `.jkf` / SFEN / USI の読み込み（ファイル選択・ドラッグ＆ドロップ・テキスト貼り付け）
  - Shift_JIS (CP932) / UTF-8 の自動判別デコード
  - 盤面操作（上下反転、手数移動、キーボード `←` / `→` / `Home` / `End` / `F` ショートカット）
- **棋譜全体の一括解析 & 形勢グラフ**
  - 時間指定（`movetime`）または深さ指定（`depth`）、任意の手数範囲で全手一括解析
  - 先手勝率（%）／評価値（±2000）切替対応のインタラクティブ形勢グラフ
  - 悪手・疑問手の自動ハイライトと先手/後手別の最善一致率サマリー
- **局面の深掘り検討（リアルタイム MultiPV）**
  - 複数候補手（MultiPV）のリアルタイム表示・盤面矢印・持ち駒打ちのゴースト駒表示
  - 盤面クリックによる自由な指し手入力と分岐手順の作成・切替・削除・分岐自動解析
- **解析結果付き KIF ダウンロード**
  - 各手の評価値（`#評価値=...`）・最善候補・読み筋コメントと分岐手順を含めて `.kifu` (UTF-8) / `.kif` (Shift_JIS) で書き出し

## Docker ビルド・実行

### 1. サーバー実行版

```bash
docker build -t kifu-analyzer:server .
docker run --rm -p 3000:3000 kifu-analyzer:server
```

主な環境変数:

- `PORT` (default: `3000`)
- `ENGINE_THREADS` (default: `2`)
- `ENGINE_HASH_MB` (default: `256`)
- `ENGINE_MAX_MULTIPV` (default: `5`)
- `MAX_SESSIONS` (default: `4`)
- `IDLE_TIMEOUT_MS` (default: `300000`)

マルチアーチビルド例:

```bash
docker buildx build --platform linux/amd64,linux/arm64 -t <registry>/kifu-analyzer:latest --push .
```

### 2. WASM スタンドアロン版

```bash
docker build -f Dockerfile.wasm -t kifu-analyzer:wasm .
docker run --rm -p 8080:80 kifu-analyzer:wasm
```

## ローカル開発

### 共通セットアップ

```bash
pnpm install
pnpm run fetch:evals
```

### WASM モード（Cloudflare Pages 向け）

```bash
YANEURAOU_DIR=/path/to/YaneuraOu EMSDK_DIR=/path/to/emsdk pnpm run build:wasm
pnpm run test:wasm
pnpm run dev
```

Cloudflare Pages ビルド設定:

- Build command: `pnpm install --frozen-lockfile && pnpm run build:web:wasm`
- Output directory: `packages/web/dist`
- COOP/COEP ヘッダは `packages/web/public/_headers` に同梱

### Remote モード（ローカルでサーバー解析を試す場合）

```bash
YANEURAOU_DIR=/path/to/YaneuraOu pnpm run build:native
pnpm run dev:server   # ターミナル 1: http://127.0.0.1:3000
pnpm run dev:remote   # ターミナル 2: Vite が /api を 3000 番へプロキシ
```

## ライセンス

- **本アプリケーション**: GNU General Public License v3.0 (`GPL-3.0-only`) — 詳細は [LICENSE](./LICENSE) を参照してください。
- **探索エンジン ([やねうら王](https://github.com/yaneurao/YaneuraOu))**: GNU General Public License v3.0 (GPLv3)
- **評価関数 ([つようら王11mini](https://yaneurao.fanbox.cc/posts/12761272))**: MIT License
- **棋譜ライブラリ ([tsshogi](https://github.com/sunfish-shogi/tsshogi))**: MIT License
