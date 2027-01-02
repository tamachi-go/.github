# リポジトリの検査

JavaScript の混入と、lint・formatter の入れ忘れを CI で検出します。本体は [tools/repo-check](../tools/repo-check) の composite action で、各リポジトリの CI から呼びます。

## 落とすもの

- JavaScript のファイル (`.js`・`.mjs`・`.cjs`・`.jsx`)。Node.js で動かすスクリプトは TypeScript で書きます。
- 使っている言語に必要な道具の呼び忘れ。CI (`.github/workflows`) とフック (`lefthook.yml`) の両方から呼びます。片方でも呼ばれていなければ落とします。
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
- 表にない種類のファイルも落とします。[languages.ts](../tools/repo-check/languages.ts) に、必要な道具か、検査しないことを足してください。表に足しても、新しいタグに上げるまでは各リポジトリで通りません。待てないときは、[例外](#例外の書き方) にします。
- HTML・CSS・SQL は、まだどのリポジトリにも lint がないので検査しません。
- `tools/spell.sh` と `tools/prose.sh` は、このリポジトリで検査しているので、シェルの有無の判定から除きます。

## 例外の書き方

`.github/repo-check.json` に、対象と理由を書きます。対象は次のとおりです。指摘にも、書く対象が出ます。

- JavaScript と、表にない種類のファイル: ファイルのパス
- 道具: `道具@ci` か `道具@hook`

```json
{
  "static/app.js": "ブラウザがそのまま読む",
  "config/app.ini": "設定ファイルで、プログラムではない",
  "shellcheck@hook": "時間がかかるので CI だけで検査する"
}
```

表にない種類のファイルの例外は、その種類を表に足したタグに上げると当てはまらなくなります。タグを上げる PR で、例外も消してください。

## 限界

コマンドは実行せず、`run:` の文字列を読みます。`make`・`pnpm run`・`npm run`・`mise run` は、リポジトリ直下の `Makefile`・`package.json`・`mise.toml` の中までたどります。

次のような呼び方は読めず、呼んでいても落とします。読める形に書き直すか、例外にしてください。ここに挙げるのは代表例です。

- シェルスクリプト・`sh -c`・ヒアドキュメント・`find -exec`・`xargs -I {}`・ほかの action の中からの呼び出し
- Makefile の変数に入れた道具の名前 (`$(LINT) run` など)
- Makefile の関数の引数 (`$(call 関数,golangci-lint run)` など)
- 引数のない `make` と、`make -C` や `make -f` で使う別の `Makefile`
- `run` を省いた `mise lint` と、`pnpm --filter <名前> lint`
- `{ run: ... }` のように 1 行にまとめた YAML と、`[tasks]` の下に `名前 = "コマンド"` と書いた mise のタスク

次の誤りは検出しません。

- 一部のファイルや条件でだけ道具を呼んでいる。オプション・`if:`・`on:`・`paths`・`glob` は見ません。`workflow_dispatch` だけのワークフローも、CI から呼んでいるとみなします。
- 道具が失敗しても無視している (`|| true`・`continue-on-error: true`)。
- 実行されない場所に書いている。`exit 0` の後ろ、呼ばれない関数、`make -n`、lefthook の `skip: true`、Git のフックでない名前の下の `run:` などです。
- `working-directory:` や `cd` で移った先で `make`・`pnpm run`・`mise run` を使っている。リポジトリ直下のファイルにある同じ名前のものを読みます。
- `case` のパターンに道具の名前がある。`shellcheck)` は除きますが、`shellcheck | shfmt)` や `(shellcheck)` は呼び出しとみなします。
- matrix の値のうち、別の変数に入るものが目標の名前と同じになっている。目標が変数なら、ワークフロー内の matrix の値をすべて当てはめるためです。

## 各リポジトリへの入れ方

1. 手元で検査を実行し、足りないものを見ます。調べるリポジトリの中で、次を実行します。`<タグ>` は、このリポジトリの最新の `v*` タグです。

   ```sh
   checker=$(mktemp -d)
   git clone --depth 1 --branch <タグ> https://github.com/tamachi-go/.github "$checker"
   mise trust "$checker"
   mise -C "$checker" install node
   "$(mise -C "$checker" which node)" "$checker/tools/repo-check/check.ts"
   ```

   手元と CI で検査のバージョンが違うと、手元で通しても CI で落ちることがあります。そのため、手順 2 と同じタグを使います。調べるリポジトリに Node.js がなくても動くよう、このリポジトリの `mise.toml` の Node.js を使います。

   指摘が出たら、指摘の文に従って直します。道具の呼び忘れ、JavaScript、表にない種類のファイルは、[例外](#例外の書き方) にもできます。検査は追跡しているファイルだけを見るので、新しく作ったファイルは `git add` してから、最後の行を実行し直します。

2. `.github/workflows/repo-check.yml` を置きます。`<タグ>` には、手順 1 と同じタグを書きます。Node.js は、リポジトリの `mise.toml` などで決めたバージョンを使います。決めていなければ、ランナーに入っているものを使います。

   TypeScript をそのまま実行するので、22.18 以降の Node.js が要ります。23 系は 23.6 以降です。それより古いと、検査せずにエラーで落ちます。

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
       name: Check this repository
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

3. `gh actions-lock` (初回のみ `gh extension install github/gh-actions-lock`) を実行し、`.github/workflows/actions.lock` もコミットします。

4. public のリポジトリでは、マージしたあとに、`main` のルールセットの必須チェックに `Check this repository` を足します。これは上の例のジョブの `name:` です。設定の場所は [新しく作るリポジトリのチェックリスト](./new-repo.md) にあります。

## 検査を変えるとき

`tools/repo-check` を変えるたびに、このリポジトリに新しいタグを付けます。Dependabot は、新しいタグが付くと各リポジトリの `uses:` と `actions.lock` を一緒に上げる PR を出します。ブランチを指定した `uses:` は上げません。

1. 変更をマージし、`main` の CI が通るのを待ちます。
2. マージしたコミットにタグを付けます。最初のタグは `v1.0.0` とし、以後は番号を上げます。

   ```sh
   git fetch origin main
   git tag <タグ> <マージしたコミット>
   git push origin <タグ>
   ```

付けたタグは動かしません。間違えたら、次の番号のタグを付けます。`v*` のタグの付け替えと削除は、ルールセットで禁止しています。

急ぐときは Dependabot を待ちません。使う側のリポジトリで `uses:` を新しいタグに書き換え、`gh actions-lock` で `actions.lock` を直します。

## このリポジトリでの使い方

```sh
mise run repo-check                                      # コミット時にも実行する
mise run ts:lint                                         # oxlint (tools/_textlint と共通)
mise run ts:fmt                                          # oxfmt
mise run ts:typecheck                                    # tsc
mise exec -- node --test tools/repo-check/check_test.ts
```
