# Renovate の共通設定

[renovate-config.json](../renovate-config.json) は org 内のリポジトリで共有する Renovate のプリセットです。各リポジトリの `renovate.json` から次のように読み込みます。

```json
{
  "extends": ["github>tamachi-go/.github:renovate-config"]
}
```

GitHub Actions (`uses:` と `.github/workflows/actions.lock`) の更新は各リポジトリの Dependabot が担当し、それ以外を Renovate が担当します。例外として、`jdx/mise-action` の `with: version` (mise 本体の版) は Dependabot が上げないので、このプリセットで Renovate に上げさせています (`.github/workflows/` と `workflow-templates/` の両方)。このリポジトリ自体も `renovate.json` でこのプリセットを読み込み、`mise.toml` のツール、`tools/_cspell` の cSpell (`package.json` と `package-lock.json`)、mise-action の `with: version` を Renovate で更新しています。各リポジトリの `mise.toml` の `SPELL_SHA` (cSpell を取ってくるこのリポジトリのコミット) も、このプリセットが上げて自動でマージします ([cSpell のワークフローテンプレート](./cspell.md#cspell-のワークフローテンプレート) を参照)。
