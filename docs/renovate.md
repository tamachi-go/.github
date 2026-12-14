# Renovate の共通設定

[renovate-config.json](../renovate-config.json) は org 内のリポジトリで共有する Renovate のプリセットです。各リポジトリの `renovate.json` から次のように読み込みます。

```json
{
  "extends": ["github>tamachi-go/.github:renovate-config"]
}
```

GitHub Actions (`uses:` と `.github/workflows/actions.lock`) の更新は各リポジトリの Dependabot が担当し、それ以外を Renovate が担当します。例外として、`jdx/mise-action` の `with: version` (mise 本体の版) は Dependabot が上げないので、このプリセットで Renovate に上げさせています (`.github/workflows/` と `workflow-templates/` の両方)。このリポジトリ自体も `renovate.json` でこのプリセットを読み込み、`mise.toml` のツール、`tools/_cspell` の cSpell (`package.json` と `package-lock.json`)、mise-action の `with: version` を Renovate で更新しています。各リポジトリの `mise.toml` の `SPELL_SHA` (cSpell を取ってくるこのリポジトリのコミット) も、このプリセットが上げて自動でマージします ([cSpell のワークフローテンプレート](./cspell.md#cspell-のワークフローテンプレート) を参照)。

## 待ち期間と自動でマージする更新

| 更新                                                            | 待ち期間                            | 自動でマージするか                        |
| --------------------------------------------------------------- | ----------------------------------- | ----------------------------------------- |
| 下の行以外                                                      | 7 日                                | patch だけする (各リポジトリの除外を除く) |
| Node.js (`mise.toml` の `node`・`.node-version`)                | 10 日                               | patch だけする                            |
| 同じタグの digest 更新 (ベースイメージの再ビルド)               | 待たない                            | しない                                    |
| 日時を返さないレジストリ (gcr.io など) の Docker イメージのタグ | 実質待たない (`timestamp-optional`) | patch ならする                            |
| `SPELL_SHA`                                                     | 待たない                            | する                                      |
| 脆弱性の修正 (`security` ラベル)                                | 待たない                            | しない (勧告を人が見る)                   |

- 待ち期間はリリースから数え、過ぎるまでブランチも PR も作りません (`internalChecksFilter: strict`)。各リポジトリの `renovate.json` で変えているもの (Go モジュールの major を 14 日にするなど) は、そのリポジトリの docs にあります
- Node.js は `node-version` データソースが `https://nodejs.org/dist/index.json` の `date` を公開日にします。これは配布ディレクトリの一番古いファイルの日付 (nodejs-dist-indexer の `dirDate`) で、LTS の版では実際の配布より最大 2 日ほど早くなります (2026 年のセキュリティリリースのうち LTS の 18 件で 0.13〜2.04 日、2023 年以降の LTS で `date` から配布物の `Last-Modified` まで最大約 2 日、GitHub のリリースの `publishedAt` まで最大約 2.9 日)。v26.15.0 は `date` が 2026-12-07、配布物の `Last-Modified` が 2026-12-09 で、7 日の待ちが実質 5 日になったので、10 日にしています。LTS でない版では差がもっと大きいことがあり (v20.6.0 で約 10 日)、10 日は LTS の版を前提にしています。`node-version` データソースは LTS でない版を不安定な版とし、Renovate は `ignoreUnstable` (既定で `true`) で今の版が LTS なら LTS の版にしか上げません。手で LTS でない版にしたときだけ、同じ major の LTS でない版が出て、10 日の前提の外になります。`mise.toml` の `node` (mise マネージャ) と `.node-version` (それを読むマネージャ) はどちらもこのデータソースを使います
- patch の PR は、ブランチのチェックがすべて通れば Renovate が自動でマージします。GitHub の auto-merge は使いません (`platformAutomerge: false`)。どのリポジトリも auto-merge を許可しておらず、private のリポジトリは必須チェックを設定できないためで、Renovate が必須でないチェックも含めてすべて通るのを待ってからマージします。チェックが落ちたり終わらなかったりした PR は開いたまま残るので、人が見ます
- グループの PR は、入っている更新がすべて patch で、どれも自動でマージする対象のときだけ自動でマージします。minor が 1 つでも混ざると、グループの PR ごと人が見ます (Renovate はグループのブランチの `automerge` を、入っている更新すべての `automerge` がそろったときだけ有効にします)
- 自動でマージしないものは各リポジトリの `renovate.json` で `automerge: false` にします (kandogo のファームウェアに入る依存など)。共通設定の規則より後に並ぶので、そちらが勝ちます
- 脆弱性の修正は `vulnerabilityAlerts` で `automerge: false` にしています。Renovate は `vulnerabilityAlerts` の設定をほかの `packageRules` より優先して当てるので、patch の修正でも自動ではマージしません
