# T3 Design System 契約 (v3.0.0)

この文書と `shared/` は `Naoshi-Git/web-tools` の T3 Design System 正本（SSOT）を定義する。`Naoshi-Git/web-tools-private` および `Naoshi-Git/web-tools-research`、`Naoshi-Git/saito-desk` は正本から片方向同期する利用側であり、利用側の独自画面・アイコン・アプリ台帳は正本へ逆同期しない。

## CSS 層

共通 CSS は `@layer tokens, base, layout, components, app;` の順序を守る。層の優先順位は宣言順で決まり、各層は次の役割を持つ。

1. `tokens`: 色、寸法、タイポグラフィ、モーション等の変数
2. `base`: reset、要素既定値、アクセシビリティ基礎（`[hidden]`, `.t3-no-transitions`, `forced-colors`, フォーカス制御、タッチ/日付入力正規化）
3. `layout`: shell、sidebar、topbar、drawer、配置（`overscroll-behavior: contain` 含む）
4. `components`: 再利用可能な部品と responsive component override
5. `app`: 個別アプリによる上書き

共通の `t3-ui.css` は各共通層の CSS を対応する `layer(...)` で import する。アプリ固有 CSS は `app` 層に置く。層外の規則は全ての層内規則より優先されるため、意図しない層外共通規則を追加しない。

## v3.0.0 実 T3 Code 0.1.17 準拠仕様

- **カラー・サーフェス階層**:
  - Light: `--t3-bg: #fcfcfc`、`--t3-sidebar-bg: #fafafa`、`--t3-surface` / `--t3-surface-raised: #ffffff`、`--t3-text-muted: #5e5e68`。
  - Dark: オブシディアン系 `--t3-bg: #09090b`、`--t3-sidebar-bg: #111113`、`--t3-surface: #141417`、`--t3-surface-raised: #1a1a1f`、透過ヘアラインボーダー `--t3-border: rgba(255, 255, 255, 0.10)` / `--t3-border-strong: rgba(255, 255, 255, 0.17)` / `--t3-border-subtle: rgba(255, 255, 255, 0.06)`、高コントラスト文字色（secondary `#b4b4be`, muted `#a1a1aa`）。
  - 追加トークン（後方互換）: `--t3-surface-raised`, `--t3-surface-subtle`, `--t3-danger-text`, `--t3-info`, `--t3-info-text`, `--t3-info-soft`, `--t3-warning`, `--t3-scrollbar-thumb`, `--t3-scrollbar-thumb-hover`, `--t3-icon-muted`, `--t3-radius-xs`, `--t3-space-1..6`, `--t3-ease`, `--t3-duration-fast`, `--t3-duration-base`。
  - モーダル・ポップオーバー用 `--t3-surface` / `--t3-surface-raised` は透過漏れ防止のため不透明を維持する。
- **寸法・タイポグラフィ**:
  - `--t3-topbar-h: 48px`、`--t3-sidebar-w: 272px`、`--t3-radius-lg: 10px`、`--t3-radius-xl: 14px`。
  - `--t3-font-sans` に `"Inter Variable"` / `system-ui`、`--t3-font-mono` に `"SF Mono"` / `"Liberation Mono"` を収録。
- **モーション・高コントラスト・フォーカス**:
  - テーマ切替時の色ズレ防止のため `applyTheme()` が `.t3-no-transitions` を一時付与し、次フレームで解除する。
  - `@media (prefers-contrast: more)` で境界線・補助文字コントラストを強化し、`@media (forced-colors: active)` で `:focus-visible` 枠を保証する。
  - `:focus-visible` のみでフォーカスリングを表示し、`:where(a, button, summary, [tabindex]):focus:not(:focus-visible)` および `dialog:focus, [tabindex="-1"]:focus` で不要な青枠残存を抑制する。
- **スクロール安定化・モバイル排他**:
  - `.t3-sidebar-body`, `.t3-right-drawer-body`, `.t3-popover-body`, `.t3-exp-tree` に `overscroll-behavior: contain`、`.t3-exp-tree` と `.portal-list` に `overflow-anchor: none` を設定する。
  - 狭幅画面（`<= 960px` / `<= 860px`）では左サイドバー・右ドロワー・フローティングポップオーバーを相互排他にし、ポップオーバーは閉時に `inert`・閉じ操作時にトリガーへフォーカス復帰する。
  - `.portal-hero #categoryFilter` は `<= 640px` で折り返し収容する。トースト通知は同時表示上限 4 件・クリック消去・モバイル幅クランプに対応する。
  - `window.resize` 処理は `requestAnimationFrame` で集約し、レイアウトスラッシングを抑える。
  - `t3-boot.js` は保存済み `t3-sidebar-width` と `t3-right-drawer-width` を先読み復元する（`FALLBACK_REGISTRY` は含めない）。

## 片方向同期対象

Public 正本から利用側へ同期する共通ファイルは次のとおり（`sync-t3-ui.sh` 経由は 8 ファイル、`saito-desk` の `sync-t3.mjs` は CSS 4 ファイル。契約文書は `docs/T3_DESIGN_SYSTEM_CONTRACT.md` へ別途同期）。

- `shared/t3-ui.css`
- `shared/t3-ui.js`
- `shared/t3-boot.js`
- `shared/css/tokens.css`
- `shared/css/base.css`
- `shared/css/layout.css`
- `shared/css/components.css`
- `shared/T3_DESIGN_SYSTEM_CONTRACT.md`

`shared/apps.json` はスイートごとのアプリ登録、`shared/icons/*` はスイート固有アイコンであり、同期対象外である。利用側固有の値に Public の `apps.json` を上書きしてはならない。

## Private 契約クラス（削除厳禁）

Public 側で未使用でも `Naoshi-Git/web-tools-private` の git-md / rab / portal が依存する。下記は名前・意味・互換動作を維持し、削除・改名しない。

`.t3-exp-toolbar`, `.t3-exp-search-wrap`, `.t3-exp-search-icon`, `.t3-exp-search-input`, `.t3-exp-search-clear`, `.t3-exp-toolbar-actions`, `.t3-exp-tree`, `.t3-exp-node`, `.t3-exp-row`, `.t3-exp-label`, `.t3-exp-caret`, `.t3-exp-icon`, `.t3-exp-meta`, `.t3-exp-children`, `.t3-exp-hover-path`, `.t3-section-title`, `.t3-panel-tab-count`, `.t3-badge-success`, `.t3-badge-warn`, `.t3-topbar-hide-md`, `.t3-exp-`。

## DOM 属性契約

共通 runtime が認識する属性は次のとおり。既存属性の意味を変えず、追加属性は後方互換にする。

- shell/registry: `data-t3-sidebar`, `data-t3-portal`, `data-t3-preload-fallback`, `data-active-app`, `data-base-path`, `data-show-search`, `data-t3-guide-href`
- drawer/sidebar/popover: `data-t3-drawer-collapse-below`（現状の CSS 対応値は既定 `960` / opt-in `720`）, `data-t3-sidebar-collapse-below`（指定幅以下で左サイドバーを既定折りたたみ）, `data-t3-sidebar-toggle`, `data-t3-drawer-toggle`, `data-t3-drawer-max`（省略時は 440px。`70vw` のように書くと、その画面だけ広げられる）, `data-t3-popover-toggle`, `data-t3-popover-close`, `data-t3-drawer-close`, `data-t3-tabs`
- settings/help/theme: `data-t3-open-settings`, `data-t3-guide-href`, `data-t3-theme-toggle`, `data-t3-theme-cycle`, `data-t3-theme-seg`

`data-t3-preload-fallback="true"` は初期同期 fallback 描画への明示的 opt-in である。指定がなければ suite registry の取得を待つ。

## JavaScript API・イベント契約

- `window.KonLabT3` は theme、cache、toast、sidebar、help、registry 等の共通 API。
- `window.KONLAB_T3_INITIAL_REGISTRY` があれば同期初期描画に使用する。
- `window.KONLAB_T3_FALLBACK_REGISTRY` は registry 読み込み失敗時の suite fallback。初期同期描画は DOM の opt-in がある場合だけ使用する。
- `konlab:shellrendered` は shell の描画完了ごとに発火し、`detail` は `{ registry, initial }`。
- `konlab:cachetoggle` は cache 有効状態変更時に発火し、`detail.enabled` を持つ。
- `konlab:cacheclear` は cache 消去完了時に発火する。

## 更新・同期手順

1. Public 正本で共通ファイルを変更し、`node scripts/verify-t3-ui.mjs` と Portal / 共通 UI QA を通す。
2. 利用側は同期スクリプト（`sync-t3-ui.sh` / `sync-t3.mjs`）を実行して正本から片方向同期する。Public から `apps.json` や `icons/*` を同期しない。
3. `package.json`、`shared/apps.json`、JS/CSS、HTML のバージョンを `node scripts/bump-version.mjs <version>` で揃え、検証を再実行する。
4. 利用側で共通契約を変更する必要が見つかった場合は、Public 正本で互換変更を行ってから同期する。利用側だけで共通ファイルを恒久修正しない。
