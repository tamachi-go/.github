# cSpell

org の各リポジトリは、このリポジトリの `tools/_cspell` で固定した cSpell を `mise run spell` で流します。入れ方は [README のセットアップ](../README.md#セットアップ) を見てください。

## `mise run spell` の動き

手元でリポジトリ全体を見るときは `mise run spell`、ファイルを指定するときは `mise run spell -- <files>` をリポジトリ直下で実行します (ファイルはリポジトリ直下からのパスで渡します。サブディレクトリからの相対パスは、直下に同じ名前のファイルがあればそちらを見て、なければ 0 files のまま通ります)。引数なしのときは `git ls-files` の一覧で追跡しているファイルだけを見ます。中身は作業ツリーから読むので、コミットしていない変更や手元で消したファイルがあると CI と結果が変わります。まだ `git add` していない新しいファイルは見ないので、ファイルを指定するか `git add` してから流してください。

`tools/_cspell` は org の各リポジトリが使う cSpell の正本です ([cSpell のワークフローテンプレート](#cspell-のワークフローテンプレート) を参照)。このリポジトリの `mise run spell` だけは、PR の変更を自分の CI で試せるよう、取ってこずに作業ツリーの `tools/_cspell/run.sh` を直接流します。cSpell は初回と `package.json`・`package-lock.json` が変わったときに、`npm ci` で `${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/cspell/deps` に入れます (各リポジトリと共有します。入れ方とその理由は `run.sh` のコメントにあります)。途中で壊れて毎回失敗するときは、エラーに出る symlink (`deps/<名前>`) か、このディレクトリを丸ごと消してください。

## cSpell のワークフローテンプレート

[workflow-templates/cspell.yml](../workflow-templates/cspell.yml) は org のワークフローテンプレートです。各リポジトリの Actions タブ → New workflow から「cSpell」を選ぶと追加できます。ワークフローは [mise-action](https://github.com/jdx/mise-action) で `mise run spell` を流します。

cSpell の版 (`tools/_cspell` の `package.json`・`package-lock.json`) と調べ方 (`tools/_cspell` の `run.sh`・`spell.sh`・`clean.sh`) はこのリポジトリにだけ置き、各リポジトリは `mise.toml` の `SPELL_SHA` に固定したこのリポジトリのコミットのものを取ってきて使います。辞書 (`cspell.config.yaml`・`project-words.txt`) は各リポジトリに置き、調べるのはそのリポジトリのファイルです。各リポジトリにはあわせて次を置いてください。

- tamachi-go/.github の [tools/spell.sh](../tools/spell.sh) を変えずに `tools/spell.sh` に写します。入口だけの小さなスクリプトで、`https://github.com/tamachi-go/.github.git` のコミット `SPELL_SHA` の `tools/_cspell` を取ってきてキャッシュ (`${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/cspell/<sha>`) に置き、その `run.sh` を流します。
  - 取りに行くのは初回と `SPELL_SHA` が変わったときだけです。一度取った sha はオフラインでも動きます。取りに行けないときは、sha と取ってくる先を出して失敗します (前に取った別の版で流すことはしません)。届かない宛先には、接続の段階で OS の時間切れ (macOS でおよそ 75 秒) まで待ちます。
  - 取ってくる先とキャッシュの場所は環境変数 `SPELL_URL`・`SPELL_CACHE_DIR` で替えられます。30 日使っていない sha は `clean.sh` が消します。
  - このリポジトリの変更をマージ前に別のリポジトリで試すときは、ブランチにコミットしてから、そのリポジトリの直下で `SPELL_URL=<このリポジトリの clone のパス> SPELL_SHA=<そのコミットの 40 桁の sha> bash tools/spell.sh` を流します (`mise run spell` では `mise.toml` の `SPELL_SHA` が環境変数より優先されるので、直接流します)。
- `mise.toml` に次を足します (node は `run.sh` の `npm ci` と cSpell に使います。slide のように `.node-version` から mise で入れているリポジトリは `[tools]` の node は要りません)。`SPELL_SHA` には、tamachi-go/.github の `main` の今のコミット (`git ls-remote https://github.com/tamachi-go/.github.git main` の sha) を書きます。後は Renovate が上げます。`SPELL_SHA` はリポジトリ直下の `mise.toml` の `[tasks.spell]` に書きます (Renovate が見るのは直下の `mise.toml` だけなので、`.mise.toml` や `mise/config.toml` には書きません)。mise の `run` は Tera のテンプレートとして読まれる (`{#` などが壊れる) ので、処理は `tools/spell.sh` に置き、ここではそれを呼ぶだけにしています。

  ```toml
  [tools]
  lefthook = "x.y.z"
  node = "x.y.z" # tools/spell.sh が取ってくる cspell の npm ci と cspell

  # cspell と調べ方は tamachi-go/.github の tools/_cspell にあり、tools/spell.sh が SPELL_SHA のコミットのものを取ってきて流す (mise は `mise run spell -- <files>` の引数を末尾に足して渡す)
  # SPELL_SHA は Renovate (tamachi-go/.github の renovate-config.json) が .github の main に合わせて上げ、CI が通れば自動でマージする
  # bash で呼ぶのは、実行権限がなくても動くようにするため
  [tasks.spell]
  description = "cspell でスペルチェックする (引数なしで追跡しているファイル全体、引数でファイルを指定)"
  run = "bash tools/spell.sh"
  env = { SPELL_SHA = "<tamachi-go/.github のコミットの 40 桁の sha>" }
  ```

- `lefthook.yml` を次の内容で置きます。このリポジトリの `lefthook.yml` には専用のフックがあるので、写しません。textlint の検査も入れるときは、`commands` に `prose` を足します ([docs/textlint.md](./textlint.md#置くもの))。

  ```yaml
  # PATH 上の別の lefthook ではなく、mise.toml で固定したバージョンでフックを動かす
  lefthook: mise exec -- lefthook

  pre-commit:
    commands:
      cspell:
        run: mise run spell -- {staged_files}
  ```
- ワークフローをテンプレートのままにせず、spell を流す step を自分で書くとき (expense の複数行の `run` や kandogo の `make spell` など) は、その step に `env` で `GH_TOKEN: ${{ github.token }}` を渡します。`tools/spell.sh` が GitHub Actions で `SPELL_SHA` が tamachi-go/.github の `main` にあるかを確かめるのに使い、渡さないと落ちます。
- 次の 2 ファイルをリポジトリ直下に置きます。

`cspell.config.yaml`

```yaml
$schema: https://raw.githubusercontent.com/streetsidesoftware/cspell/main/cspell.schema.json
version: '0.2'
dictionaryDefinitions:
    - name: project-words
      path: ./project-words.txt
dictionaries:
    - project-words
ignorePaths:
    - 'node_modules'
```

`project-words.txt` (辞書に無い単語を 1 行 1 語で追加)

```text
lefthook
tamachi
```

ワークフローは `actions.lock` で固定しているので、追加後に `gh actions-lock` を実行して `.github/workflows/actions.lock` もコミットしてください。

## cSpell の版と調べ方を変えるとき

cSpell の版は Renovate の npm manager がこのリポジトリの `tools/_cspell` で (共通設定の待ち期間 7 日を過ぎてから) 上げます。patch の更新は、チェックがすべて通れば人を通らずに自動でマージされます ([Renovate の共通設定](./renovate.md#待ち期間と自動でマージする更新))。`main` に入ると、Renovate が各リポジトリに `SPELL_SHA` を上げる PR を (待ち期間なしで、曜日も選ばずに) 出し、そのリポジトリの CI がすべて通ったら自動でマージします。各リポジトリではそれを取り込んだ後の最初の `mise run spell` で新しい版を取ってきます。各リポジトリで cSpell の版を手で揃える箇所はありません。`main` の先頭が変わるたびに (README や docs だけの変更でも) 各リポジトリに PR が来ます。Renovate は lock を作り直すとき npm に `--before` を渡すので、間接依存も公開から 7 日たった版になります (待ち期間なしで出すセキュリティ修正と、次の再試行を除く)。既存の lock に `--before` より新しい版があって npm が `ETARGET` で失敗すると、Renovate は `--before` を外して入れ直します (Renovate の `lib/modules/manager/npm/post-update/npm.ts`)。そのときは間接依存の 7 日待ちが効かないまま、patch なら自動でマージされます。これは受け入れています。手元で lock を作り直すときは `tools/_cspell` の `node_modules` と `package-lock.json` を両方消してから `cd tools/_cspell && mise exec -- npm install --ignore-scripts --no-audit --no-fund --min-release-age=7` を実行してください (`node_modules` が残っていると作り直しません。できた `node_modules` は `.gitignore` で無視します。`--min-release-age` は npm 11.10.0 から。mise の Node.js に付く npm で使えます)。

[cspell-consumers.yml](../.github/workflows/cspell-consumers.yml) (ジョブ名 `cspell-consumers`) は PR のたびに起動します。`tools/_cspell`・`tools/spell.sh`・`mise.toml`・`mise.lock`・このワークフローと、変わったかを判定する `tools/relevant-changes.sh` のどれかが変わっていれば検査します。public の slide・assets・printgocco・kandogo・tinygo-packages-driver の `main` を checkout します。それぞれの全体を PR のバージョンで見ます。取ってくるのは各リポジトリにコミットされている `tools/spell.sh` (まだなければ PR のもの) で、Renovate の PR が `SPELL_SHA` だけを変えたときと同じ組み合わせです。`mise.toml` に `SPELL_SHA` があれば、Renovate が拾える書き方かも見ます。これから写す PR の `tools/spell.sh` でも、空のキャッシュから取ってくるところを試します。変わっていなければすぐ成功で終わるので、必須チェックにしています。誤字が出たら、先にそのリポジトリで直すか `project-words.txt` に足します。

- private の docs・expense はここから読めません。Renovate の PR でそれぞれの cSpell ワークフローが落ちると、自動でマージされずに残るので、そのリポジトリで直してから通します。見張りの対象のリポジトリを private にしたら、このワークフローと、同じ一覧を持つほかのワークフローから外します。外すのは、そのリポジトリの checkout と、step やスクリプトの引数です。残すと、このリポジトリの `GITHUB_TOKEN` では読めません。そのワークフローに関係するファイルを変える PR で、checkout するジョブが落ちます。`cspell-consumers.yml` では、そのジョブが必須チェックの `cspell-consumers` なので、PR をマージできなくなります。`copied-scripts.yml` は、週 1 回の実行でも落ちます。一部のワークフローからだけ外すと、`tools/check-consumers.sh` の検査が CI で落ちます。
- テンプレートを写したリポジトリの `cspell` と、このリポジトリの `cspell`・`cspell-consumers` のジョブは 15 分で打ち切ります (独自のワークフローの kandogo の `cspell` も同じく 15 分)。打ち切られたチェックは通っていない扱いになり、Renovate の PR は自動でマージされずに残り、このリポジトリの PR は必須チェックが通りません。ログで止まった所を見て、ネットワークから取ってくるところ (checkout・mise とツールの取得・`gh api`・`git fetch`・`npm ci` など) の待ちで止まったときだけ Re-run します。
- kandogo は `tools/spell.sh` と `mise.toml` の `[tasks.spell]` の `SPELL_SHA` はほかと同じ形ですが、`lefthook.yml` とワークフローは独自で、lefthook と CI は `make spell` を流し、`make spell` が `mise run spell` を呼びます。ここでは `make` や kandogo の mise のツール (go など) に頼らず、ほかのリポジトリと同じく `bash tools/spell.sh` を直接流します。
- 見張りの CI はこのリポジトリの `mise.toml` の node で流すので、cSpell の更新が各リポジトリの node より新しい版を要求しても気づけません (各リポジトリの Renovate の PR で落ちます)。
- 各リポジトリの `tools/spell.sh` は写したときのままで、Renovate は `SPELL_SHA` だけを上げるので、`run.sh`・`spell.sh`・`clean.sh` は古い `tools/spell.sh` から呼ばれても動くようにします (入口が渡す引数、cwd (各リポジトリの `tools/`)、`SPELL_CACHE_DIR` だけに頼り、新しく渡すものに頼るときは、それがなくても動くようにします)。古い sha の `clean.sh` も、それを使うリポジトリ・worktree から共有のキャッシュで流れ続けるので、キャッシュの置き方を変えるときは、古い `clean.sh` が新しい置き方のものを消さないようにします。今の `clean.sh` は、ディレクトリを指す `<sha>` の symlink を指す先の時刻で古いと決めて symlink だけを消すので、将来 `<sha>` を symlink で公開するなら、入口が指す先の時刻を進め、指す先の片付けも別に用意します。
- `tools/spell.sh` を変えたときは、各リポジトリの `tools/spell.sh` に手で写します。public のリポジトリの写し忘れは [copied-scripts.yml](../.github/workflows/copied-scripts.yml) が週 1 回の検査で見つけます。private の docs・expense は手元で見ます ([手順](./textlint.md#写したスクリプトのずれを見る))。

このリポジトリの `main` に入ったコード (`tools/_cspell` のスクリプトと npm の依存) は、Renovate の自動マージで各リポジトリに入り、各メンバーの手元と各リポジトリの CI でそのまま走ります。cSpell とその依存の patch は、7 日待ってから人を通らずにこのリポジトリで自動でマージされ、`SPELL_SHA` の自動マージを経て各リポジトリの手元と CI で動きます。これは受け入れています。このリポジトリは承認者を置かずにセルフマージで運用しています。その代わり `cspell-consumers` を必須チェックにして、public のリポジトリで cSpell が通らなくなる変更をマージできないようにしています。各リポジトリの PR で `SPELL_SHA` に `main` にないコミット (マージされていない PR のものなど) を書くと、Renovate の更新と見分けにくい小さな差分のまま、その中身が CI と手元で走ります。そのため `tools/spell.sh` は GitHub Actions では、実際に使う `SPELL_SHA` が `main` にあるか (`gh api repos/tamachi-go/.github/compare/<sha>...main` が `ahead` か `identical`) を取りに行く前に確かめ、なければ落とします。`SPELL_URL` を既定から替えるのも、このリポジトリ (`cspell-consumers`) 以外では落とします。防ぐのは、`mise.toml` の `SPELL_SHA` の値だけが変わる差分 (Renovate の更新と同じ形) で `main` にない sha を入れることだけです。この確かめは PR で変えられる設定の中で動くので、次を変える PR は防げません。各リポジトリでこれらを変える PR は、レビューで注意して見てください。

- ワークフロー (`.github/workflows/` と、そこから呼ぶ action・スクリプト)
- `tools/spell.sh`
- mise の設定ファイル (`mise.toml` の `[tasks.spell]` の `env`・`run` や `[env]`、`.mise.toml`・`mise.local.toml` など。`GITHUB_ACTIONS` や `GITHUB_REPOSITORY` を 1 行足すだけでも確かめが外れます)
- mise の `[env]` が読み込む `.env` などのファイル (`_.file`・`_.source`)

cSpell の設定 (`cspell.config.yaml` など) の `import` で読み込む設定やプラグインも、`SPELL_SHA` の確かめとは別に前からある危険として、レビューで注意して見てください。

`GH_TOKEN` は `tools/spell.sh` の確かめにだけ使い、cSpell と npm の依存には環境変数として渡しません。渡さないだけで、同じユーザーで走るコードからは親の mise の環境が読めるので、隠せるわけではありません。token は `contents: read` です。

手元の `tools/spell.sh` はこの確かめをしないので、手元では PR を取り込む前の `SPELL_SHA` の変更に気をつけてください。

`.github/workflows/` と `workflow-templates/` の Actions は、Dependabot が 1 つの PR で一緒に上げます ([dependabot.yml](../.github/dependabot.yml) の `groups`)。手で変えるときは両方を同じ版に揃えます。ずれていると [template-actions.yml](../.github/workflows/template-actions.yml) の検査 (`tools/check-template-actions.sh`) が落ちます。Dependabot の PR で落ちたら、その PR のブランチに `.github/workflows/` と `workflow-templates/` の版を揃えるコミットを足してください。どちらの場合も、`.github/workflows/` の `uses:` を変えたら `gh actions-lock` ([初回の準備](./new-repo.md)) を流し、`.github/workflows/actions.lock` も一緒にコミットします。mise-action の `with: version` は Renovate が `.github/workflows/` と `workflow-templates/` を一緒に上げます。
