# Web Tools 作業契約

このリポジトリ `Naoshi-Git/web-tools` は T3 Design System の正本（SSOT）であり、バンドラや `node_modules` を持たない静的 HTML / CSS / Classic JavaScript 構成で動作します。下流の `Naoshi-Git/web-tools-private`（および `Naoshi-Git/web-tools-research`、`Naoshi-Git/saito-desk`）は、本リポジトリから共通ファイルを片方向同期して利用します。同期と契約の詳細は [`shared/T3_DESIGN_SYSTEM_CONTRACT.md`](shared/T3_DESIGN_SYSTEM_CONTRACT.md) を参照してください。

## 変更時に守ること

### 片方向同期対象の共通8ファイル

下流 `web-tools-private` 側の同期スクリプト（`sync-t3-ui.sh`）が本リポジトリから片方向同期する対象は、次の共通8ファイルです。

- `shared/t3-ui.css`
- `shared/t3-ui.js`
- `shared/t3-boot.js`
- `shared/css/tokens.css`
- `shared/css/base.css`
- `shared/css/layout.css`
- `shared/css/components.css`
- `shared/T3_DESIGN_SYSTEM_CONTRACT.md`

`shared/t3-ui.js` は同期契約上の単一ファイルであるため分割しないでください。`shared/apps.json` と `shared/icons/` はスイート固有の登録情報・アイコンであり、`shared/dock.js` と `shared/viewport.js` は本リポジトリ内の PDF 系ツール共用スクリプトであるため、下流への同期対象には含まれません。

### Private 契約クラス 21 種と描画・CSS 層契約

- 下流 `web-tools-private`（git-md / rab / portal 等）が依存する次の Private 契約クラス 21 種は、本リポジトリ内のアプリで未使用であっても削除・改名しないでください（`scripts/verify-t3-ui.mjs` で全 21 種の存在を検査しています）。
  `.t3-exp-toolbar`, `.t3-exp-search-wrap`, `.t3-exp-search-icon`, `.t3-exp-search-input`, `.t3-exp-search-clear`, `.t3-exp-toolbar-actions`, `.t3-exp-tree`, `.t3-exp-node`, `.t3-exp-row`, `.t3-exp-label`, `.t3-exp-caret`, `.t3-exp-icon`, `.t3-exp-meta`, `.t3-exp-children`, `.t3-exp-hover-path`, `.t3-section-title`, `.t3-panel-tab-count`, `.t3-badge-success`, `.t3-badge-warn`, `.t3-topbar-hide-md`, `.t3-exp-`
- `FALLBACK_REGISTRY` を全ページで無条件に先行描画しないでください。`window.KONLAB_T3_INITIAL_REGISTRY` または DOM の `[data-t3-preload-fallback="true"]` がある場合だけ同期初期描画を行います。
- 共通 CSS は `@layer tokens, base, layout, components, app;` の宣言順を守り、各アプリ固有のスタイルは `@layer app` 内に記述してください。
- `pdf-editor/fonts/` 配下の `.ttf` フォント 7 書体とライセンス文書は、`pdf-lib` による文字埋め込みに必須であるため削除しないでください。

## ファイル構成とセクション索引

無差別な `grep` / `cat` の連発や長大ファイルの全文・分割再読込を避けるため、まず以下の索引から対象ファイルと行範囲を特定し、必要な範囲だけを読んでください。

### 共通基盤・ポータル・検証スクリプト

| パス | 行数 | 役割と主なセクション位置 |
| --- | ---: | --- |
| `index.html` | 70 | スイートのポータル画面（`shared/apps.json` からツール一覧を描画） |
| `package.json` | 41 | スイートおよび収録 4 ツールのバージョン定義と `verify:t3` スクリプト |
| `shared/apps.json` | 94 | Public スイートのアプリ台帳（`shared/t3-ui.js` 内の `FALLBACK_REGISTRY` と一致必須） |
| `shared/t3-boot.js` | 23 | `<head>` 先頭で同期実行する最小初期化（テーマ属性と保存済みサイドバー／右ドロワー幅の先読み復元） |
| `shared/t3-ui.css` | 12 | `@layer` 順序宣言と共通4層 CSS のバージョン付き `@import` |
| `shared/css/tokens.css` | 162 | Light / Dark カラートークン、寸法、タイポグラフィ、モーション、`prefers-contrast` 対応 |
| `shared/css/base.css` | 136 | リセット、`[hidden]`、`.t3-no-transitions`、`:focus-visible`、`forced-colors` 対応 |
| `shared/css/layout.css` | 586 | L8 App Shell・左サイドバー・トップバー、L357 ワークスペースと右ドロワー、L531 狭幅レスポンシブ・印刷 |
| `shared/css/components.css` | 1,853 | L8 ナビ・検索、L106 設定カード、L174 ボタン・タブ・トグル・ステッパー・バッジ、L667 ドロップゾーン・トースト・読み込み表示、L1027 ポップオーバー・設定モーダル・`?` ヘルプ、L1305 ポータル画面、L1490 共通 Explorer Tree（`.t3-exp-*`）、L1762 スキップリンク・補助クラス |
| `shared/t3-ui.js` | 2,182 | `window.KonLabT3` 本体。L27 テーマ管理、L145 IndexedDB + LRU キャッシュ、L438 トースト・ステッパー、L511 左サイドバー開閉・リサイズ、L760 ポップオーバー・右ドロワー・タブ、L1138 `?` ヘルプ、L1287 共通設定モーダル、L1554 全画面 D&D、L1597 `FALLBACK_REGISTRY` とシェル自動描画 |
| `shared/dock.js` | 79 | PDF 系ツール共用の右ドロワー／下パネル間ペイン移動・高さ変更（`WebToolsDock`） |
| `shared/viewport.js` | 151 | PDF 系ツール共用の Figma 風パン（中・右ドラッグ、`Space`＋ドラッグ）とホイール送り／拡大 |
| `shared/icons/` | — | 各画面の SVG / 96px PNG / Apple Touch / OGP アイコン一式（旧 `favicon.png` は廃止） |
| `scripts/verify-t3-ui.mjs` | 233 | T3 契約・バージョン・リンク・DOM ID・Private 契約クラス 21 種・アイコンの静的検証 |
| `scripts/bump-version.mjs` | 66 | `package.json`、`shared/apps.json`、各 HTML / JS / CSS のバージョン一括更新 |
| `.github/workflows/t3-contract.yml` | 14 | `main` への `push` と `pull_request` で `scripts/verify-t3-ui.mjs` を実行する CI 定義 |

### N-in-1 PDF / A3拡大・見開きPDF (`n-in-1-pdf/`)

| パス | 行数 | 役割と主なセクション位置 |
| --- | ---: | --- |
| `n-in-1-pdf/index.html` | 596 | N-in-1 割付ツールの画面定義（`data-t3-drawer-collapse-below="960"`） |
| `n-in-1-pdf/a3-index.html` | 461 | A3 拡大・見開き PDF ツールの画面定義（`data-t3-drawer-collapse-below="960"`） |
| `n-in-1-pdf/guide.html` | 181 | N-in-1 / A3 共用の使い方ガイド画面（補足文書は `n-in-1-pdf/README.md`） |
| `n-in-1-pdf/script.js` | 2,600 | N-in-1 本体。L230 設定正規化・プリセット、L440 Undo/Redo、L594 キャッシュ復元・PDF 読込、L907 JSON バックアップ、L962 選択・一括操作・Explorer 更新、L1443 遅延描画とレイアウトプレビュー、L1872 `pdf-lib` 最終 PDF 生成・印刷出力、L2300 初期化 |
| `n-in-1-pdf/a3-script.js` | 1,841 | A3 見開き・単ページ A3 全画面（`isA3Full`）混在と自動 90° 回転・出力制御 |
| `n-in-1-pdf/explorer-model.js` | 772 | DOM 非依存の 3 階層（PDF > Sheet > Page）データモデル、シート割付計算（L243）、並べ替え・複製・非表示操作（L404） |
| `n-in-1-pdf/explorer-ui.js` | 1,171 | Explorer ツリー UI、複数選択、ドラッグ＆ドロップ（L179）、右クリックメニュー（L279）、ツリー描画（L609） |
| `n-in-1-pdf/pdf-shared.js` | 1,108 | 共用ランタイム。プリセット保存、読み込み進捗、LRU ページレンダラ（L76）、遅延キュー（L156）、出力履歴ストアと UI（L316, L441） |
| `n-in-1-pdf/viewer.js` | 254 | 紙面ビューアの表示倍率管理と拡大時の可視ページ高精細再描画 |
| `n-in-1-pdf/workbench.js` | 382 | 紙面プレビュー上での直接ページ選択・ドラッグ並べ替え作業面 |
| `n-in-1-pdf/styles.css` | 2,357 | `@layer app` スタイル。L5 ワークスペース・右ドロワー、L765 ガイド画面、L988 Explorer ツリー、L1918 出力履歴・提案バー |

### PDF 注釈エディター (`pdf-editor/`)

| パス | 行数 | 役割と主なセクション位置 |
| --- | ---: | --- |
| `pdf-editor/index.html` | 420 | PDF 注釈エディターの画面定義（`data-t3-drawer-collapse-below="960"`、試用 PDF は `pdf-editor/sample.pdf`） |
| `pdf-editor/script.js` | 1,626 | 画面統合と編集操作。L61 PDF 読込、L411 SVG ページ表示、L687 Undo/Redo と状態更新、L814 ツール操作、L1117 拡大縮小、L1465 PDF 保存、L1584 キーボードショートカット |
| `pdf-editor/pdf-model.js` | 1,560 | DOM 非依存の content stream 解析・書き戻し。L48 トークナイザ、L240 描画状態解釈、L540 リソース書き出し、L632 ページ解析、L711 赤入れ・注釈の部品グループ化規則、L937 変形・新規図形、L1337 PDF 保存 |
| `pdf-editor/text-engine.js` | 928 | 文字処理とフォント管理。L97 同梱 `.ttf` 読込、L153 書式読取、L322 組み直し、L660 禁則折り返し、L761 囲み・塗り、L888 Web フォント反映 |
| `pdf-editor/rich-editor.js` | 716 | 紙面下フローティング文字入力欄、文字単位の書式編集（L195）、紙面リアルタイム下見（L577） |
| `pdf-editor/panel.js` | 657 | 右・下パネル。L34 ポータブル部品化とコピー＆ペースト、L188 部品パレット、L333 フォント状態表示、L368 ファイル・ページ一覧、L511 レイヤー切替 |
| `pdf-editor/export.js` | 607 | 容量段階圧縮（L43）、無圧縮 ZIP（L182）、結合・生徒別・ページ番号別の一括書き出し（L201, L301）と PDF 再編成（L552） |
| `pdf-editor/store.js` | 542 | IndexedDB 差分保管。L39 編集差分変換、L217 自動保存、L339 復元、L442 JSON バックアップ |
| `pdf-editor/roster.js` | 381 | QR 読取（L19）としおり解析（L181）による生徒ごとの区分管理・表示範囲切替 |
| `pdf-editor/reference.js` | 262 | 模範解答・過去答案などの並列参照表示と編集中ページへの追従 |
| `pdf-editor/batch.js` | 201 | 選択部品を他生徒の同一ページへ一括反映する処理 |
| `pdf-editor/paint.js` | 189 | 図形・文字・PDF 由来部品に共通する線・塗り・文字書式の読み書き |
| `pdf-editor/changelog.js` | 113 | 初期状態との差分から編集結果の JSON 修正ログを生成 |
| `pdf-editor/menu.js` | 71 | 紙面上の右クリックコンテキストメニュー |
| `pdf-editor/style.css` | 340 | `@font-face` 定義（`pdf-editor/fonts/` 配下 7 書体）と `@layer app` スタイル |

### TIFF / 画像アノテーター (`tiff-annotator/`)

| パス | 行数 | 役割と主なセクション位置 |
| --- | ---: | --- |
| `tiff-annotator/index.html` | 496 | TIFF アノテーターの画面定義（`data-t3-drawer-collapse-below="720"`、`data-t3-sidebar-collapse-below="1120"`） |
| `tiff-annotator/script.js` | 3,200 | アノテーター本体。L13 定数・DOM・LRU キャッシュ・状態、L270 設定と IndexedDB セッション永続化（L351）、L680 画像別 Undo/Redo、L789 高ビット深度 TIFF デコードと分位点コントラスト正規化、L1333 座標変換と 60fps HiDPI Canvas 描画（L1396）、L1583 一覧・統計 UI、L1960 色クラス管理、L2297 JPEG / CSV / JSON 出力、L2512 ポインタ・キーボード・UI 操作、L3039 初期化 |
| `tiff-annotator/style.css` | 1,111 | `@layer app` スタイル。L291 キャンバスとフローティング UI、L490 右ドロワー 4 タブ（画像一覧・統計・色クラス・設定） |
| `tiff-annotator/plan.md` | 41 | 設計メモ |

### Mini Apps (`miniapps/`)

| パス | 役割と主な内容 |
| --- | --- |
| `miniapps/index.html` | Mini Apps 入口ページ（通常のトップツール一覧・ショートカットには混ぜない） |
| `miniapps/miniapps.css` | Mini Apps 入口ページの `@layer app` スタイル |
| `miniapps/make10/index.html` | Make 10 ナンバープレート数式パズルの画面定義（`data-t3-sidebar-collapse-below="1120"`） |
| `miniapps/make10/solver.js` | 厳密有理数（BigInt）・完全有限探索エンジン、段階判定、代表解ランキング、実探索イベント、ランダム問題生成 |
| `miniapps/make10/play.js` | DOM 非依存のブロック合体式自力解答エンジンおよび端末内履歴管理ヘルパー（`Make10Play`） |
| `miniapps/make10/app.js` | 画面制御、ブロック盤面操作、任意表示の信号機・ヒント、実探索ログ再生、全解展開、設定・端末内履歴永続化 |
| `miniapps/make10/style.css` | Make 10 固有の `@layer app` スタイル（ナンバープレート風入力、ブロック盤面、履歴、iOS Safari ズーム・タップ・safe-area 配慮） |
| `tests/make10-solver.test.mjs` | Make 10 ソルバー単体テスト（Node `node:test`） |
| `tests/make10-play.test.mjs` | Make 10 ブロック合体・履歴ヘルパー単体テスト（Node `node:test`） |

## 検証・バージョン管理・Git / CI 運用

### スクリプトと検証コマンド

- 共通 UI や各 HTML・JS・CSS を変更したら必ず `node scripts/verify-t3-ui.mjs` を実行してください（`package.json` の `npm run verify:t3` と同内容ですが、`node` 直接実行のほうが起動が速く約 50 ms で完了します）。バージョンと `?v=` クエリの整合、ローカルリンク存在、ドロワー・`shared/t3-boot.js`・`data-t3-preload-fallback` 契約、重複 ID と `getElementById()` 参照先、CSS `@layer` 順序と SSOT バナー、Private 契約クラス 21 種、`FALLBACK_REGISTRY` と `shared/apps.json` の一致、`shared/icons/` 参照を一括検証します。
- バージョン変更には `node scripts/bump-version.mjs <version>` を使い、`package.json`、`shared/apps.json`、各 HTML・JS・CSS のバージョン表記を更新したうえで `node scripts/verify-t3-ui.mjs` を再実行してください。
- PR 作成前の定型チェックは `node scripts/verify-t3-ui.mjs && git diff --stat` の 1 コマンドで確認できます。

### 軽量クローンと `sparse-checkout`（下流同期・部分取得時）

`pdf-editor/fonts/` が約 19.3 MB を占めるため、下流の同期処理などで `shared/` とルート直下のファイル（`package.json` 等）のみを取得する場合は次のように指定します。

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/Naoshi-Git/web-tools.git
cd web-tools
git sparse-checkout set shared
```

Git 既定の `--cone` モードはディレクトリ名のみを受け付け、リポジトリ直下のファイル（`package.json` など）は自動的に展開されます。`git sparse-checkout set shared package.json` のようにファイル名を引数へ渡すと `--cone` モードでエラーになるため指定しないでください。

### PR 作成後の CI 確認と待機

`.github/workflows/t3-contract.yml`（ジョブ `T3 contract / verify`）が `main` への `push` と `pull_request` で `node scripts/verify-t3-ui.mjs` を実行します。PR 作成後の CI 待機でシェルの `sleep` ループや `gh pr checks --watch` による長時間ポーリングは行わず、T3 Code の親スレッドで完了を待つ場合は `watch_pull_request` を使い、スポットの状態確認には単発の `gh pr checks`（または `pull_request_read`）を使ってください。
