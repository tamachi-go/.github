## .github

orgsの情報と、org の各リポジトリで共有する設定をまとめるものです。

| 場所                                           | 役割                                                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [profile/](./profile/README.md)                | org のプロフィール (https://github.com/tamachi-go に出る README と画像)                                                |
| [SECURITY.md](./SECURITY.md)                   | org の全リポジトリ共通のセキュリティポリシー                                                                           |
| [renovate-config.json](./renovate-config.json) | 各リポジトリの `renovate.json` が読み込む Renovate の共通設定                                                          |
| [workflow-templates/](./workflow-templates/)   | org のワークフローテンプレート (cSpell・Prose)                                                                         |
| [tools/\_cspell/](./tools/_cspell/)            | org の各リポジトリが使う cSpell の版 (`package.json`・`package-lock.json`) と調べ方 (`run.sh`・`spell.sh`・`clean.sh`) |
| [tools/spell.sh](./tools/spell.sh)             | 各リポジトリに写す入口。`SPELL_SHA` のコミットの `tools/_cspell` を取ってきて流す                                      |
| [tools/\_textlint/](./tools/_textlint/)        | 日本語の Markdown を検査する textlint の設定・辞書・スクリプト                                                         |
| [tools/prose.sh](./tools/prose.sh)             | 各リポジトリに写す入口。`PROSE_SHA` のコミットの `tools/_textlint` を取得して実行する                                  |

## セットアップ

コミット時に [lefthook](https://github.com/evilmartians/lefthook) でステージしたファイルに cSpell をかけます。lefthook も CI の `cSpell` ワークフローも [mise](https://mise.jdx.dev) のタスク `mise run spell` で同じ cSpell を動かします。lefthook と Node.js のバージョンは `mise.toml` に、cSpell の版は `tools/_cspell` の `package.json` と `package-lock.json` (間接依存まで) に固定しています。Docker は不要です。

clone 後に一度だけ次を実行してください。mise は 2026.11.15 以降が必要です。

```sh
mise install                   # lefthook・Node.js・shellcheck・shfmt・actionlint を入れる
mise exec -- lefthook install  # Git フックを設定
```

`mise.toml` のツールの配布元とチェックサムは `mise.lock` に固定しています。`mise.toml` のツールのバージョンを手で変えたら、`mise lock` を実行して `mise.lock` も一緒にコミットします。Renovate の PR では、Renovate が両方を更新します。

CI では、`mise.lock` を配布元の情報から作り直し、コミットしたものと同じかを検査します。手元では `bash tools/check-mise-lock.sh` で同じ検査を実行できます。手元の `mise.lock` は変わりません。URL やチェックサムの違いで落ちたら、先に原因を確かめます。直すときは `rm mise.lock && mise lock` で作り直します。`mise.lock` を残したまま `mise lock` を実行しても、直らない値があります。

`mise run spell` は Git と bash を使います。リポジトリ全体を見るときは `mise run spell`、ファイルを指定するときは `mise run spell -- <files>` をリポジトリ直下で実行します (ファイルはリポジトリ直下からのパスで渡します)。見るファイル・作業ツリーとの関係・キャッシュの場所と壊れたときは [docs/cspell.md](./docs/cspell.md#mise-run-spell-の動き) にあります。

コミット時には、ステージした Markdown の変更行も [textlint](https://textlint.org) で検査します。手元で実行するときは `mise run prose` です。使い方と辞書の足し方は [docs/textlint.md](./docs/textlint.md) にあります。

シェルスクリプトは shellcheck と shfmt で、ワークフローとそのテンプレートは actionlint で検査します。コミット時には、対応するファイルをステージしたときだけ実行し、シェルスクリプトの書式は自動で整形します。CI では、関係するファイルが変わったときにすべて検査します。手元では次を実行します。

```sh
mise run sh:lint     # shellcheck
mise run sh:fmt      # shfmt で整形する
mise run actionlint
```

[tools/spell.sh](./tools/spell.sh) は各リポジトリに同じものを写しているので、shfmt の対象から外しています。

## cSpell のワークフローテンプレート

[workflow-templates/cspell.yml](./workflow-templates/cspell.yml) は org のワークフローテンプレートです。各リポジトリは `mise.toml` の `SPELL_SHA` に固定したこのリポジトリのコミットの `tools/_cspell` を取ってきて使います。各リポジトリに置くもの、版の上げ方、レビューで注意して見るものは [docs/cspell.md](./docs/cspell.md#cspell-のワークフローテンプレート) にあります。

## docs

- [docs/cspell.md](./docs/cspell.md): `mise run spell` の動き、cSpell のワークフローテンプレートと各リポジトリに置くもの、cSpell の版と調べ方を変えるとき (`SPELL_SHA` の確かめとその限界)
- [docs/textlint.md](./docs/textlint.md): `mise run prose` の使い方、辞書の足し方、誤検知したときの対処、[ほかのリポジトリで使う](./docs/textlint.md#ほかのリポジトリで使う) ときに置くもの、[スクリプトを変えるとき](./docs/textlint.md#スクリプトを変えるとき)
- [docs/repo-check.md](./docs/repo-check.md): JavaScript の混入と、lint・formatter の入れ忘れの検査、例外の書き方、各リポジトリへの入れ方
- [docs/renovate.md](./docs/renovate.md): Renovate の共通設定と、Dependabot との分担、待ち期間と自動でマージする更新
- [docs/new-repo.md](./docs/new-repo.md): 新しく作る・公開するリポジトリのチェックリスト、private から public にするとき

## ライセンス

[MIT License](./LICENSE)

`profile/square.png` は MIT License の対象外です (ライセンスは [tamachi-go/assets](https://github.com/tamachi-go/assets#ライセンス) を参照)。
