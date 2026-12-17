# asyncmux

[ドキュメント](https://tai-kun.github.io/asyncmux/)

非同期処理の相互排他を制御するための TypeScript ライブラリーと、そのドキュメントを管理する pnpm モノレポです。

## セットアップ

[mise](https://mise.jdx.dev/) をインストールし、リポジトリーのルートで次のコマンドを実行します。

```sh
mise install
pnpm install
pnpm exec playwright install --with-deps
```

Node.js は 22.24.0 以上の 22 系、24.24.0 以上の 24 系、26.15.0 以上の 26 系、または 27 系以上が必要です（24 系を推奨）。

## 開発

```sh
mise run test:check   # ルートの検証（フォーマット・lint・型チェックなど）
mise test             # 全ワークスペースのテスト（test:check を含む）
mise check            # コードの自動修正とワークスペースの整列
mise build            # 公開パッケージのビルド
mise web              # ドキュメントの開発サーバーを起動
```

- パッケージ単位の検証は `packages/asyncmux` で `mise test` を実行します。Node.js 向けテストとブラウザー向けテスト、静的検証をまとめて実行します。
- カバレッジを取得する場合は、`packages/asyncmux` で `mise run test:coverage` を実行します。Node.js 向けのレポートは `packages/asyncmux/coverage/node`、ブラウザー向けは `packages/asyncmux/coverage/browser` に出力されます（各 HTML レポートは `index.html` を開いて確認できます）。
- ベンチマークを実行する場合は、`packages/asyncmux` で `pnpm exec vp test bench --config ./.config/vite.bench.config.ts --run` を実行します。
- パッケージの公開前検証（`publint` と `attw`）はビルド後に `node scripts/ci/verify-packages.mjs packages/asyncmux` で実行できます。

## リリース

GitHub Actions の「リリース」ワークフローを手動で実行します。初回公開時には npm の trusted publishing の設定が必要です。

## 依存関係の更新

「依存関係の更新」ワークフローが 3 日おきの 12:00（JST）に `mise update` を実行し、差分があれば「依存関係の更新」という Issue を作成または更新します。Issue は使い回されるため、更新のたびに Issue が増えることはありません。

- 手動で実行する場合は、Actions の「依存関係の更新」を選び、必要なら `dry-run` を有効にします。
- 取り込むにはローカルで `mise update` を実行し、差分を確認してからコミットします。ワークフローはブランチを push しないため、必要な権限は `issues: write` だけです。
- 完全な差分は実行結果の `update.patch` アーティファクト（7 日間保持）に含まれます。
