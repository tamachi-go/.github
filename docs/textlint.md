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
- マージのコミットでは、`--staged` は HEAD に加えて、取り込むコミットとも比べます。どちらと比べても増えた指摘だけを出すので、取り込んだだけの文では止まりません。衝突を解消するときに書いた文や、両側の文を組み合わせた文は検査します。
- マージの途中に引数なしで実行すると、取り込んだ行も変更した行として検査します。
- 次のときは、新しいファイルと同じく全体を検査します。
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

前後の言葉から意味が決まる形だけを足してください。たとえば「流す」は、コマンドやテストが目的語のときだけ指摘します。言い換え先は基本形で書き、活用した形にも同じものを案内します。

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

## バージョンを変えるとき

textlint・ルールと、TypeScript・oxlint・oxfmt のバージョンは、`tools/_textlint` の 2 つのファイルだけに書きます。`package.json` と `package-lock.json` です。更新は cSpell と同じく Renovate が行います ([Renovate の共通設定](./renovate.md))。

手元で lock を作り直すときは、`tools/_textlint` の `node_modules` と `package-lock.json` を消してから次を実行します。公開から 7 日たっていないバージョンを入れないためのオプションを付けています。

```sh
cd tools/_textlint && mise exec -- npm install --ignore-scripts --no-audit --no-fund --min-release-age=7
```

依存は `${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/textlint` に入ります。壊れて毎回失敗するときは、このディレクトリを消してください。
