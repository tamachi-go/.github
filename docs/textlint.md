# textlint

日本語の Markdown を [textlint](https://textlint.org) で検査します。コミット時 (lefthook) と PR の CI (`Prose` ワークフロー) で動きます。

## 使い方

```sh
mise run prose              # main との merge-base から変更した行
mise run prose -- --staged  # ステージした行 (lefthook が使う)
mise run prose -- --all     # 追跡しているファイル全体
```

- 対象は拡張子が `.md` のファイルです。既存の文にも指摘が残っているので、ふだんは変更した行だけを検査します。
- 複数行にわたる文は、1 行だけを変えても文全体を検査します。
- 変更した行でも、変更前の同じ文に同じ指摘があれば出しません。次のときは出します。
  - 文を少しでも変えた。その文の指摘をすべて出します。
  - 同じ文を写して増やした。増えた分を出します。
  - 変更前は同じ文に指摘がなかった。検査の対象外だった引用の文を、本文に移したときなどです。
- 変更前として比べるのは、引数なしなら main との merge-base、`--staged` なら HEAD の同じファイルです。git が改名と判定したときは、元のファイルと比べます。
- マージのコミットでは、`--staged` は HEAD に加えて、取り込むコミットとも比べます。どちらの比較でも出る指摘だけを出すので、ふつうは取り込んだだけの文では止まりません。衝突を解消するときに書いた文は検査します。次の例外があります。
  - 両側に同じ文があると、マージでその文が重複しても指摘しないことがあります。衝突した両側の行をそのまま残したときや、両側が別の場所に足した文を git が自動でマージしたときなどです。main を取り込んだときは、増えた分を PR の CI で指摘します。
  - こちらのブランチで改名して大きく書き換えたファイルでは、取り込んだだけの文も指摘することがあります。main を取り込んだときは、PR の CI でも指摘します。
  - 衝突のない `git merge` は、git が pre-commit を呼ばないので検査しません。両側の行がつながって 100 字を超えた文などは、PR の CI で指摘します。
- マージの途中に引数なしで実行すると、取り込んだ行も変更した行として検査します。
- 次のときは、新しいファイルと同じく全体を検査します。マージのコミットでは、どちらの比較でも全体が対象になるときだけです。
  - 改名を git が判定できない。改名を `git add` していないときや、内容を大きく変えたときです。
  - `.txt` など Markdown でないファイルを `.md` に改名した。
- 引数なしのときは、コミットしていない変更と、まだ `git add` していない新しいファイルも検査します。
- main 以外と比べるときは、環境変数 `PROSE_BASE` にコミットかブランチを指定します。
- 指摘は `ファイル:行: 内容 「該当箇所」 (ルール)` の形で出します。該当箇所は、辞書の指摘なら一致した語を 【】 で囲んで前後 10 字までを、長さの指摘なら文の先頭の 20 字を表示します。改行や ESC などの制御文字は `\n` や `\u{1b}` の形で表示します。

  ```text
  a.md:3: 流し => 実行する 「手元でコマンドを【流し】て確認する」 (prh)
  ```

- 終了コードは、指摘があれば 1、検査できなければ 2 です。比べるコミットがない浅い clone なども 2 で止まります。

## ルール

設定は [tools/\_textlint/.textlintrc.json](../tools/_textlint/.textlintrc.json) にあります。

| ルール            | 指摘するもの                                               |
| ----------------- | ---------------------------------------------------------- |
| `sentence-length` | 100 字を超える文                                           |
| `prh`             | 辞書 [prh.yml](../tools/_textlint/prh.yml) にある言い換え |

冗長な表現は、「対応・確認・設定・検証・変更・実行」に「を行う」が続く形だけを辞書で検査します。専用のルール `ja-no-redundant-expression` は、指摘の位置がずれることがあり、変更した行の指摘を選べないので使いません。

`prh` は見出しと表も検査します。引用・斜体・画像の代替テキストと、`[文字列](URL)` 形式のリンクの文字列は対象外です。

`sentence-length` は次のように数えます。

- `<br>` と強制改行 (行末の空白 2 つなど) は文の区切りとして扱います。ただの改行では区切りません。
- インラインコードと URL は、中身の長さによらず 1 字と数えます。URL は、`[文字列](URL)` の URL と、そのまま書いた URL の両方です。
- リンクの文字列は 1 字ずつ数えます。
- 見出し・表・引用と、英語だけの文は対象外です。

## 辞書の足し方

1. `tools/_textlint/prh.yml` の `rules` に、言い換え先 (`expected`) と正規表現 (`pattern`) を足します。
2. `tools/_textlint/prose_test.ts` の `textCases` に、指摘する例と指摘しない例を足します。
3. `mise exec -- node --test tools/_textlint/prose_test.ts` を実行します。
4. `mise run prose -- --all` で、既存の文への誤検知がないかを見ます。
5. PR を出したら、各リポジトリで増える指摘を見ます ([次の節](#各リポジトリで増える指摘を見る))。

前後の言葉から意味が決まる形だけを足してください。たとえば「流す」は、コマンドやテストが目的語のときだけ指摘します。言い換え先は基本形で書き、活用した形にも同じものを案内します。

## 各リポジトリで増える指摘を見る

`tools/_textlint` を変える PR では、[prose-consumers.yml](../.github/workflows/prose-consumers.yml) が、変える前と後の検査を public の各リポジトリの `main` 全体に実行します。増えた指摘と減った件数は、ジョブの summary に出ます。

- 各リポジトリの検査は変更した行だけを見るので、指摘が増えてもジョブは落としません。誤検知があれば、辞書のパターンを狭めます。
- 検査できないリポジトリがあるときは落とします。
- 言い換え先や表示の形を変えると、同じ箇所の指摘でも、増えた指摘と減った指摘の両方に数えます。

private のリポジトリは CI から読めないので、手元で同じ比較を実行します。比べる元は、`origin/main` とブランチが分かれたコミットです。

```sh
mise exec -- bash tools/compare-prose.sh origin/main <リポジトリのパス>...
```

検査するのは、渡したリポジトリで追跡しているファイルの、作業ツリーの内容です。出力には private のリポジトリの文章が入るので、PR や Issue に貼らないでください。

## 誤検知したとき

指摘を行ごとに無効にする書き方は用意していません。

- 辞書の誤検知は、`prh.yml` のパターンを狭め、その文を指摘しない例としてテストに足します。
- 言葉そのものを説明する文では、その言葉をインラインコードにすると指摘されません。
- 長さの指摘は、文を分けるか箇条書きにします。

## スクリプトを変えるとき

`tools/_textlint` のスクリプトは TypeScript で書き、Node.js でそのまま実行します。Node.js は型を検査しないので、変えたら次も実行します。

```sh
mise run ts:lint       # oxlint
mise run ts:fmt        # oxfmt で整形する
mise run ts:typecheck  # tsc
mise exec -- node --test tools/_textlint/prose_test.ts
```

コミット時には、TypeScript かその設定を変えたときだけ lint・整形・型検査をします。TypeScript の書式の崩れではコミットを止めず、自動で整形したものをコミットに入れます。テストは時間がかかるので、コミット時には実行しません。CI ではすべて実行します。規則と書式は slide リポジトリに合わせています。

検査に要る依存は `package.json` の `dependencies` に、lint・整形・型検査だけに使うものは `devDependencies` に書きます。`mise run prose` は `devDependencies` を入れません。`ts:*` のタスクは、自分で依存を `tools/_textlint/node_modules` に入れます。`ts:*` が毎回失敗するときは、このディレクトリを消してください。

`tools/prose.sh` を変えたときは、次を実行します。空のキャッシュから取得するので、ネットワークが要ります。

```sh
mise exec -- bash tools/prose_test.sh
```

## ほかのリポジトリで使う

各リポジトリは、このリポジトリの 1 つのコミットを `PROSE_SHA` で指定し、その `tools/_textlint` を取得して使います。辞書とルールは各リポジトリには置きません。org の外のリポジトリでも、同じ手順で使えます。

### 置くもの

1. [tools/prose.sh](../tools/prose.sh) を、変えずに `tools/prose.sh` に写します。
2. リポジトリ直下の `mise.toml` に次を足します。`PROSE_SHA` には、`git ls-remote https://github.com/tamachi-go/.github.git main` の sha を書きます。Node.js を `.node-version` から mise で入れているなら、`[tools]` の `node` は要りません。

   ```toml
   [tools]
   lefthook = "x.y.z"
   node = "x.y.z" # tools/prose.sh が取得する textlint の npm ci と textlint

   # PROSE_SHA は Renovate が tamachi-go/.github の main に合わせて上げる
   [tasks.prose]
   description = "Markdown の日本語を textlint で検査する (引数なしで main から変更した行、--staged でステージした行、--all で全体)"
   run = "bash tools/prose.sh"
   env = { PROSE_SHA = "<tamachi-go/.github のコミットの 40 桁の sha>" }
   ```

3. cSpell を使っているリポジトリでは、上の `mise.toml` の例に出てくる `textlint` と `tamachi` を `project-words.txt` に足します。すでにある語は足さなくてかまいません。
4. `lefthook.yml` の `pre-commit` の `commands` に `prose` を足します。cSpell のフックと両方を入れると、次の形になります。

   ```yaml
   # PATH 上の別の lefthook ではなく、mise.toml で固定したバージョンでフックを動かす
   lefthook: mise exec -- lefthook

   pre-commit:
     commands:
       cspell:
         run: mise run spell -- {staged_files}
       prose:
         run: mise run prose -- --staged
   ```

5. [workflow-templates/prose.yml](../workflow-templates/prose.yml) を `.github/workflows/prose.yml` に置きます。org のリポジトリでは、Actions タブ → New workflow の「Prose」からも追加できます。
6. `gh actions-lock` を実行し、`.github/workflows/actions.lock` もコミットします。
7. `renovate.json` で [Renovate の共通設定](./renovate.md) を読み込みます。`PROSE_SHA` は `SPELL_SHA` と同じ PR で上がり、チェックがすべて通れば自動でマージされます。

ワークフローを自分で書くときは、`mise run prose` の step に `env` で `GH_TOKEN` と `PROSE_BASE` を渡します。checkout には `fetch-depth: 0` が要ります。

### 仕組み

- 取得するのは、初回と `PROSE_SHA` が変わったときだけです。取得したコミットは、オフラインでも動きます。初回は npm の依存も取得します。
- 取得したものは、依存と同じ `${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/textlint` の `<sha>/` に置きます。30 日使っていないものは消します。
- 取得元とキャッシュの場所は、環境変数 `PROSE_URL` と `PROSE_CACHE_DIR` で替えられます。
- 検査するのは、今いるディレクトリのリポジトリです。取得できないときなどは、終了コード 2 で止まります。
- GitHub Actions では、`PROSE_SHA` が tamachi-go/.github の `main` にあるコミットかを先に確認します。`main` になければ止まります。`PROSE_URL` も替えられません。
- この確認で防げないリスクは、`SPELL_SHA` と同じです。[docs/cspell.md](./cspell.md#cspell-の版と調べ方を変えるとき) の一覧を、`tools/prose.sh` と `[tasks.prose]` に読み替えてください。
- `PROSE_SHA` だけを上げる PR でも、CI はそのコミットの辞書・設定・ルールを読み込み、textlint が動くことを確認します。

このリポジトリの変更をマージ前に試すときは、変更をコミットしてから、試すリポジトリの直下で次を実行します。

```sh
PROSE_URL=<このリポジトリの clone のパス> PROSE_SHA=<コミットの sha> bash tools/prose.sh
```

各リポジトリに写した `tools/prose.sh` は、Renovate では新しくなりません。

- `tools/prose.sh` を変えたときは、各リポジトリに手で写します。写し忘れは、[次の節](#写したスクリプトのずれを見る) の検査で見つけます。
- `tools/_textlint/run.sh` と `tools/_cspell/clean.sh` は、古い `tools/prose.sh` も取得するので、移動や改名をしません。

### 写したスクリプトのずれを見る

[copied-scripts.yml](../.github/workflows/copied-scripts.yml) は、public の各リポジトリの `tools/prose.sh` と `tools/spell.sh` が、このリポジトリのものと同じかを見ます。

- スクリプトを変える PR では、まだ写していないので必ずずれます。警告だけを出し、落としません。
- `main` では毎週月曜に実行し、ずれか、`tools/spell.sh` がないリポジトリがあれば落とします。手動でも実行できます。
- `tools/prose.sh` がまだないリポジトリは飛ばし、飛ばしたことを summary に出します。
- 60 日活動がないと、GitHub が定期実行を無効にします。次の結果が `active` でなければ、Actions の画面から有効に戻します。

  ```sh
  gh api repos/tamachi-go/.github/actions/workflows/copied-scripts.yml --jq .state
  ```

private のリポジトリは手元で見ます。このリポジトリと調べるリポジトリの `main` を最新にしてから、このリポジトリの直下で次を実行します。比べるのは、このリポジトリの作業ツリーのファイルと、渡したリポジトリの `HEAD` のコミットです。

```sh
bash tools/check-copied-scripts.sh <リポジトリのパス>...
```

## バージョンを変えるとき

textlint・ルールと、TypeScript・oxlint・oxfmt のバージョンは、`tools/_textlint` の 2 つのファイルだけに書きます。`package.json` と `package-lock.json` です。更新は cSpell と同じく Renovate が行います ([Renovate の共通設定](./renovate.md))。

手元で lock を作り直すときは、`tools/_textlint` の `node_modules` と `package-lock.json` を消してから次を実行します。公開から 7 日たっていないバージョンを入れないためのオプションを付けています。

```sh
cd tools/_textlint && mise exec -- npm install --ignore-scripts --no-audit --no-fund --min-release-age=7
```

依存は `${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/textlint` に入ります。壊れて毎回失敗するときは、このディレクトリを消してください。
