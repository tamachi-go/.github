# リポジトリの検査

JavaScript の混入と、lint・formatter の入れ忘れを CI で検出します。本体は [tools/repo-check](../tools/repo-check) の composite action で、各リポジトリの CI から呼びます。

## 落とすもの

- JavaScript のファイル (`.js`・`.mjs`・`.cjs`・`.jsx`)。Node.js で動かすスクリプトは TypeScript で書きます。
- 使っている言語に必要な道具が、CI (`.github/workflows`) かフック (`lefthook.yml`) から呼ばれていない。
- `.github/workflows` の `name:` と `run-name:` に、ASCII 以外の文字がある。
- 当てはまらなくなった例外と、理由のない例外。

言語は、追跡しているファイルの拡張子で決めます。

| 言語         | 必要な道具                                         |
| ------------ | -------------------------------------------------- |
| Go           | `gofmt`・`golangci-lint`                           |
| TypeScript   | `oxlint`・`oxfmt`・型検査 (`tsc` など)             |
| Vue          | `oxlint`・`oxfmt`・型検査 (`vue-tsc`・`vize check`) |
| シェル       | `shellcheck`・`shfmt`                              |
| Python       | `ruff check`・`ruff format`                        |
| ワークフロー | `actionlint`                                       |

- `gofmt` は、`.golangci.yml` の `formatters` で有効にして golangci-lint から動かしてもかまいません。
- 表にない種類のファイルも落とします。[languages.ts](../tools/repo-check/languages.ts) に、必要な道具か、検査しないことを足してください。
- HTML・CSS・SQL は、まだどのリポジトリにも lint がないので検査しません。
- `tools/spell.sh` と `tools/prose.sh` は、このリポジトリで検査しているので、シェルの有無の判定から除きます。

## 例外の書き方

`.github/repo-check.json` に、対象と理由を書きます。対象は、JavaScript ならファイルのパス、道具なら `道具@ci` か `道具@hook` です。指摘にも、書く対象が出ます。

```json
{
  "static/app.js": "ブラウザがそのまま読む",
  "shellcheck@hook": "時間がかかるので CI だけで検査する"
}
```

## 限界

コマンドは実行せず、`run:` の文字列を読みます。`make`・`pnpm run`・`npm run`・`mise run` は、リポジトリ直下の `Makefile`・`package.json`・`mise.toml` の中までたどります。

次の呼び方は読めず、呼んでいても落とします。読める形に書き直すか、例外にしてください。

- シェルスクリプト・`sh -c`・`find -exec`・ほかの action の中からの呼び出し
- Makefile の変数に入れた道具の名前 (`$(LINT) run` など)
- 引数のない `make` と、`make -C` などで使う別の `Makefile`
- `{ run: ... }` のように 1 行にまとめた YAML と、`[tasks]` の下に `名前 = "コマンド"` と書いた mise のタスク

次の誤りは検出しません。

- 一部のファイルや条件でだけ道具を呼んでいる。オプション・`if:`・`paths`・`glob` は見ません。
- matrix の値のうち、別の変数に入るものが目標の名前と同じになっている。目標が変数なら、ワークフロー内の matrix の値をすべて当てはめるためです。

## 各リポジトリへの入れ方

1. `.github/workflows/repo-check.yml` を置きます。Node.js は、リポジトリの `mise.toml` などで決めたバージョンを使います。

   ```yaml
   name: Repo check

   on:
     push:
       branches:
         - main
     pull_request:

   permissions:
     contents: read

   jobs:
     check:
       runs-on: ubuntu-latest
       timeout-minutes: 15
       steps:
         - uses: actions/checkout@<バージョン>
           with:
             persist-credentials: false
         - uses: jdx/mise-action@<バージョン>
           with:
             version: <mise のバージョン>
         - uses: tamachi-go/.github/tools/repo-check@<タグ>
   ```

2. `gh actions-lock` を実行し、`.github/workflows/actions.lock` もコミットします。

`<タグ>` には、このリポジトリの `v1.0.0` の形のタグを書きます。新しいタグを付けると、Dependabot が `uses:` と `actions.lock` を一緒に上げます。ブランチで指定すると上がりません。

手元では、調べるリポジトリの中で次を実行します。

```sh
mise exec -- node <このリポジトリの clone のパス>/tools/repo-check/check.ts
```

## このリポジトリでの使い方

```sh
mise run repo-check                                      # コミット時にも実行する
mise run ts:lint                                         # oxlint (tools/_textlint と共通)
mise run ts:fmt                                          # oxfmt
mise run ts:typecheck                                    # tsc
mise exec -- node --test tools/repo-check/check_test.ts
```
