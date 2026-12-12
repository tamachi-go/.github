## .github

orgsの情報をまとめるものです。

## セットアップ

コミット時に [lefthook](https://github.com/evilmartians/lefthook) でステージしたファイルに cSpell をかけます。lefthook も CI の `cSpell` ワークフローも [mise](https://mise.jdx.dev) のタスク `mise run spell` で同じ cSpell を動かします。lefthook と Node.js のバージョンは `mise.toml` に、cSpell の版は `tools/_cspell` の `package.json` と `package-lock.json` (間接依存まで) に固定しています。Docker は不要です。

clone 後に一度だけ次を実行してください。

```sh
mise install                   # lefthook・Node.js を入れる
mise exec -- lefthook install  # Git フックを設定
```

`mise run spell` は Git と bash を使います。

手元でリポジトリ全体を見るときは `mise run spell`、ファイルを指定するときは `mise run spell -- <files>` をリポジトリ直下で実行します (ファイルはリポジトリ直下からのパスで渡します。サブディレクトリからの相対パスは、直下に同じ名前のファイルがあればそちらを見て、なければ 0 files のまま通ります)。引数なしのときは `git ls-files` の一覧で追跡しているファイルだけを見ます。中身は作業ツリーから読むので、コミットしていない変更や手元で消したファイルがあると CI と結果が変わります。まだ `git add` していない新しいファイルは見ないので、ファイルを指定するか `git add` してから流してください。

`tools/_cspell` は org の各リポジトリが使う cSpell の正本です ([cSpell のワークフローテンプレート](#cspell-のワークフローテンプレート) を参照)。このリポジトリの `mise run spell` だけは、PR の変更を自分の CI で試せるよう、取ってこずに作業ツリーの `tools/_cspell/run.sh` を直接流します。cSpell は初回と `package.json`・`package-lock.json` が変わったときに、`npm ci` で `${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/cspell/deps` に入れます (各リポジトリと共有します。入れ方とその理由は `run.sh` のコメントにあります)。途中で壊れて毎回失敗するときは、エラーに出る symlink (`deps/<名前>`) か、このディレクトリを丸ごと消してください。

## Renovate の共通設定

[renovate-config.json](./renovate-config.json) は org 内のリポジトリで共有する Renovate のプリセットです。各リポジトリの `renovate.json` から次のように読み込みます。

```json
{
  "extends": ["github>tamachi-go/.github:renovate-config"]
}
```

GitHub Actions (`uses:` と `.github/workflows/actions.lock`) の更新は各リポジトリの Dependabot が担当し、それ以外を Renovate が担当します。例外として、`jdx/mise-action` の `with: version` (mise 本体の版) は Dependabot が上げないので、このプリセットで Renovate に上げさせています (`.github/workflows/` と `workflow-templates/` の両方)。このリポジトリ自体も `renovate.json` でこのプリセットを読み込み、`mise.toml` のツール、`tools/_cspell` の cSpell (`package.json` と `package-lock.json`)、mise-action の `with: version` を Renovate で更新しています。各リポジトリの `mise.toml` の `SPELL_SHA` (cSpell を取ってくるこのリポジトリのコミット) も、このプリセットが上げて自動でマージします ([cSpell のワークフローテンプレート](#cspell-のワークフローテンプレート) を参照)。

## cSpell のワークフローテンプレート

[workflow-templates/cspell.yml](./workflow-templates/cspell.yml) は org のワークフローテンプレートです。各リポジトリの Actions タブ → New workflow から「cSpell」を選ぶと追加できます。ワークフローは [mise-action](https://github.com/jdx/mise-action) で `mise run spell` を流します。

cSpell の版 (`tools/_cspell` の `package.json`・`package-lock.json`) と調べ方 (`tools/_cspell` の `run.sh`・`spell.sh`・`clean.sh`) はこのリポジトリにだけ置き、各リポジトリは `mise.toml` の `SPELL_SHA` に固定したこのリポジトリのコミットのものを取ってきて使います。辞書 (`cspell.config.yaml`・`project-words.txt`) は各リポジトリに置き、調べるのはそのリポジトリのファイルです。各リポジトリにはあわせて次を置いてください。

- このリポジトリの [tools/spell.sh](./tools/spell.sh) を変えずに `tools/spell.sh` に写します。入口だけの小さなスクリプトで、`https://github.com/tamachi-go/.github.git` のコミット `SPELL_SHA` の `tools/_cspell` を取ってきてキャッシュ (`${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/cspell/<sha>`) に置き、その `run.sh` を流します。
  - 取りに行くのは初回と `SPELL_SHA` が変わったときだけです。一度取った sha はオフラインでも動きます。取りに行けないときは、sha と取ってくる先を出して失敗します (前に取った別の版で流すことはしません)。届かない宛先には、接続の段階で OS の時間切れ (macOS でおよそ 75 秒) まで待ちます。
  - 取ってくる先とキャッシュの場所は環境変数 `SPELL_URL`・`SPELL_CACHE_DIR` で替えられます。30 日使っていない sha は `clean.sh` が消します。
  - このリポジトリの変更をマージ前に別のリポジトリで試すときは、ブランチにコミットしてから、そのリポジトリの直下で `SPELL_URL=<このリポジトリの clone のパス> SPELL_SHA=<そのコミットの 40 桁の sha> bash tools/spell.sh` を流します (`mise run spell` では `mise.toml` の `SPELL_SHA` が環境変数より優先されるので、直接流します)。
- `mise.toml` に次を足します (node は `run.sh` の `npm ci` と cSpell に使います。slide のように `.node-version` から mise で入れているリポジトリは `[tools]` の node は要りません)。`SPELL_SHA` には、このリポジトリの `main` の今のコミット (`git ls-remote https://github.com/tamachi-go/.github.git main` の sha) を書きます。後は Renovate が上げます。mise の `run` は Tera のテンプレートとして読まれる (`{#` などが壊れる) ので、処理は `tools/spell.sh` に置き、ここではそれを呼ぶだけにしています。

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

- `lefthook.yml` はこのリポジトリのものをそのまま使います。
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

前の形 (各リポジトリに `tools/_cspell` を置く形) から移すときは、次のようにします。

- `tools/_cspell` と `.gitignore` の `/tools/_cspell/node_modules/` の行を消し、`tools/spell.sh` を写します。
- `mise.toml` の `spell:deps` タスクを消し、`[tasks.spell]` とそのコメント、`[tools]` の node のコメントを上の例で置き換え、`SPELL_SHA` を書きます。`SPELL_SHA` はリポジトリ直下の `mise.toml` の `[tasks.spell]` に書きます (Renovate が見るのは直下の `mise.toml` だけなので、`.mise.toml` や `mise/config.toml` には書きません)。
- `.github/workflows/cspell.yml` の `mise run spell` の step に、テンプレートと同じく `GH_TOKEN: ${{ github.token }}` を渡します (expense のように step がテンプレートと違うリポジトリは、置き換えずにその step に `env` を足すだけにします)。
- `renovate.json` が [Renovate の共通設定](#renovate-の共通設定) を読み込んでいることを確かめます。`SPELL_SHA` を上げて自動でマージする設定は共通設定にあり、各リポジトリには要りません。自動マージは、Renovate がその PR のチェック (cSpell など) がすべて通ったのを見てから行います。
- `lefthook.yml` の cspell のコメント、`.github/workflows/cspell.yml` のコメント、`renovate.json` の description、README などの docs にある `tools/_cspell` への言及を、このリポジトリの `tools/_cspell` を使う形に直します。
- slide は `pnpm remove cspell` で `package.json` と `pnpm-lock.yaml` から cSpell を外し、`scripts/spell.sh`、`spell` タスクの `depends` と `env`、cSpell のワークフローの pnpm を入れる step と `pnpm install` も外します (cSpell に pnpm の依存は要らなくなります)。slide の `mise.toml` のコメントは全角の括弧で書いているので、例も全角に直して写します。

### cSpell の版と調べ方を変えるとき

cSpell の版は Renovate の npm manager がこのリポジトリの `tools/_cspell` で (共通設定の待ち期間 7 日を過ぎてから) 上げます。`main` に入ると、Renovate が各リポジトリに `SPELL_SHA` を上げる PR を (待ち期間なしで、曜日も選ばずに) 出し、そのリポジトリの CI がすべて通ったら自動でマージします。各リポジトリではそれを取り込んだ後の最初の `mise run spell` で新しい版を取ってきます。各リポジトリで cSpell の版を手で揃える箇所はありません。`main` の先頭が変わるたびに (README だけの変更でも) 各リポジトリに PR が来ます。Renovate は lock を作り直すとき npm に `--before` を渡すので、間接依存も公開から 7 日たった版になります (待ち期間なしで出すセキュリティ修正と、既存の lock に新しすぎる版があって `--before` が失敗したときの `--before` なしの再試行を除く)。手元で lock を作り直すときは `tools/_cspell` の `node_modules` と `package-lock.json` を両方消してから `cd tools/_cspell && mise exec -- npm install --ignore-scripts --no-audit --no-fund --min-release-age=7` を実行してください (`node_modules` が残っていると作り直しません。できた `node_modules` は `.gitignore` で無視します。`--min-release-age` は npm 11.10.0 から。mise の Node.js に付く npm で使えます)。

[cspell-consumers.yml](./.github/workflows/cspell-consumers.yml) (ジョブ名 `cspell-consumers`) は PR のたびに起動し、`tools/_cspell`・`tools/spell.sh`・`mise.toml`・このワークフローが変わっていれば、public の slide・assets・printgocco の `main` を checkout して、PR の版でそれぞれの全体を見ます。取ってくるのは各リポジトリにコミットされている `tools/spell.sh` (まだなければ PR のもの) で、Renovate の PR が `SPELL_SHA` だけを変えたときと同じ組み合わせです。`mise.toml` に `SPELL_SHA` があれば、Renovate が拾える書き方かも見ます。これから写す PR の `tools/spell.sh` でも、空のキャッシュから取ってくるところを試します。変わっていなければすぐ成功で終わるので、必須チェックにしています。誤字が出たら、先にそのリポジトリで直すか `project-words.txt` に足します。

- private の docs・expense はここから読めません。Renovate の PR でそれぞれの cSpell ワークフローが落ちると、自動でマージされずに残るので、そのリポジトリで直してから通します。
- kandogo は自分の Makefile で cSpell を流しており、この形を使わないので対象外です (`mise.toml` に `SPELL_SHA` がないので、Renovate も PR を出しません)。
- 見張りの CI はこのリポジトリの `mise.toml` の node で流すので、cSpell の更新が各リポジトリの node より新しい版を要求しても気づけません (各リポジトリの Renovate の PR で落ちます)。
- 各リポジトリの `tools/spell.sh` は写したときのままで、Renovate は `SPELL_SHA` だけを上げるので、`run.sh`・`spell.sh`・`clean.sh` は古い `tools/spell.sh` から呼ばれても動くようにします (入口が渡す引数、cwd (各リポジトリの `tools/`)、`SPELL_CACHE_DIR` だけに頼り、新しく渡すものに頼るときは、それがなくても動くようにします)。古い sha の `clean.sh` も、それを使うリポジトリ・worktree から共有のキャッシュで流れ続けるので、キャッシュの置き方を変えるときは、古い `clean.sh` が新しい置き方のものを消さないようにします。今の `clean.sh` は、ディレクトリを指す `<sha>` の symlink を指す先の時刻で古いと決めて symlink だけを消すので、将来 `<sha>` を symlink で公開するなら、入口が指す先の時刻を進め、指す先の片付けも別に用意します。
- `tools/spell.sh` を変えたときは、各リポジトリの `tools/spell.sh` に手で写します。

このリポジトリの `main` に入ったコード (`tools/_cspell` のスクリプトと npm の依存) は、Renovate の自動マージで各リポジトリに入り、各メンバーの手元と各リポジトリの CI でそのまま走ります。このリポジトリは承認者を置かずにセルフマージで運用しています。その代わり `cspell-consumers` を必須チェックにして、public のリポジトリで cSpell が通らなくなる変更をマージできないようにしています。各リポジトリの PR で `SPELL_SHA` に `main` にないコミット (マージされていない PR のものなど) を書くと、Renovate の更新と見分けにくい小さな差分のまま、その中身が CI と手元で走ります。そのため `tools/spell.sh` は GitHub Actions では、実際に使う `SPELL_SHA` が `main` にあるか (`gh api repos/tamachi-go/.github/compare/<sha>...main` が `ahead` か `identical`) を取りに行く前に確かめ、なければ落とします。`SPELL_URL` を既定から替えるのも、このリポジトリ (`cspell-consumers`) 以外では落とします。防ぐのは、`mise.toml` の `SPELL_SHA` の値だけが変わる差分 (Renovate の更新と同じ形) で `main` にない sha を入れることだけです。この確かめは PR で変えられる設定の中で動くので、次を変える PR は防げません。各リポジトリでこれらを変える PR は、レビューで注意して見てください。

- ワークフロー (`.github/workflows/` と、そこから呼ぶ action・スクリプト)
- `tools/spell.sh`
- mise の設定ファイル (`mise.toml` の `[tasks.spell]` の `env`・`run` や `[env]`、`.mise.toml`・`mise.local.toml` など。`GITHUB_ACTIONS` や `GITHUB_REPOSITORY` を 1 行足すだけでも確かめが外れます)
- mise の `[env]` が読み込む `.env` などのファイル (`_.file`・`_.source`)

cSpell の設定 (`cspell.config.yaml` など) の `import` で読み込む設定やプラグインも、`SPELL_SHA` の確かめとは別に前からある危険として、レビューで注意して見てください。

`GH_TOKEN` は `tools/spell.sh` の確かめにだけ使い、cSpell と npm の依存には環境変数として渡しません。渡さないだけで、同じユーザーで走るコードからは親の mise の環境が読めるので、隠せるわけではありません。token は `contents: read` です。

手元の `tools/spell.sh` はこの確かめをしないので、手元では PR を取り込む前の `SPELL_SHA` の変更に気をつけてください。

Dependabot が更新するのは `.github/workflows/` 配下だけです。`.github/workflows/cspell.yml` の Actions が更新されたら、`workflow-templates/cspell.yml` も同じバージョンに手動で揃えてください。mise-action の `with: version` は Renovate が `.github/workflows/` と `workflow-templates/` を一緒に上げます。

## 新しく作る・公開するリポジトリのチェックリスト

リポジトリの設定は org から引き継がれないので、作成後に下のとおりに設定します。

- [ ] Settings → General → Pull Requests
  - Allow squash merging だけ ON (Default commit message は「Pull request title and commit details」)、merge commit と rebase merging は OFF
  - Always suggest updating pull request branches を ON
  - Automatically delete head branches を ON
- [ ] public の場合は `main` をルールセットで守る。Settings → Rules → Rulesets → New branch ruleset で、Enforcement status を Active、Target branches に Include default branch を追加し、Bypass list は空のままにして (管理者も `main` に直接 push できないようにするため)、次を ON にします。Free プランなので private リポジトリではルールセットもブランチ保護も使えません (lefthook と CI で守り、CI が通ってからマージします)。
  - Restrict deletions と Block force pushes
  - Require a pull request before merging (Required approvals は 0、Allowed merge methods は Squash だけ)
  - Require status checks to pass に各リポジトリの CI のジョブを追加し (例: slide は `cspell` と `build`、.github は `cspell` と `cspell-consumers`、kandogo は `ci-ok` と `cspell`)、Require branches to be up to date before merging を ON にします。必須チェックの候補はワークフローが一度実行されるまで出ないので、下の cSpell を追加して CI を回してから設定します。
- [ ] Code security
  - public: org の構成「tamachi-go default」が新規 public リポジトリに自動で適用されます (Dependabot alerts・secret scanning・push protection・Private vulnerability reporting)。
  - private: GitHub Advanced Security ベースの org 構成を使えないため、Settings → Code security で Dependabot alerts を手動で ON にします。Dependabot security updates は OFF のままにします (修正 PR は Renovate が出すため)。
- [ ] [cSpell のワークフローテンプレート](#cspell-のワークフローテンプレート) から `.github/workflows/cspell.yml` を追加し、`tools/spell.sh`・`mise.toml`・`lefthook.yml`・`cspell.config.yaml`・`project-words.txt` を置く。public の場合は、このリポジトリの [cspell-consumers.yml](./.github/workflows/cspell-consumers.yml) の一覧にも足す。`gh actions-lock` (初回のみ `gh extension install github/gh-actions-lock`) で `.github/workflows/actions.lock` を生成してコミット (lock は実行時に強制されるので、無いとワークフローが失敗します)。
- [ ] `.github/dependabot.yml` で GitHub Actions だけを更新対象にする。

  ```yaml
  version: 2
  updates:
    - package-ecosystem: github-actions
      directory: /
      schedule:
        interval: weekly
      cooldown:
        default-days: 7
  ```

- [ ] `renovate.json` で [Renovate の共通設定](#renovate-の共通設定) を読み込む (`mise.toml` のツールを更新するため。cSpell はこのリポジトリで上げます)。Renovate アプリは org 全体に入っているので onboarding PR が自動で作られます (先に自前の `renovate.json` をマージするか、PR を閉じる)。
- [ ] `mise exec -- lefthook install` を実行し、コミット時に cSpell がかかることを確かめる ([セットアップ](#セットアップ) を参照)。
- [ ] public の場合は `LICENSE` (MIT) を置き、README のライセンス欄で第三者の素材 (ロゴ・画像など) を対象外と明記する ([slide](https://github.com/tamachi-go/slide#ライセンス) や下記を参照)。画像だけを置く [assets](https://github.com/tamachi-go/assets#ライセンス) は例外で MIT ではなく、tamachi.go の改変部分は CC0 1.0 (Go Gopher のデザインは CC BY 4.0) です。
- [ ] public の場合は Settings → Actions → General → Approval for running fork pull request workflows from contributors を Require approval for all external contributors にし、fork からの PR のワークフロー実行に承認を求める。
- [ ] About の Description・Topics を設定する (public では必須、Website は任意)。
- [ ] public の場合は org のプロフィール ([profile/README.md](./profile/README.md)) の「プロジェクト」の表に足す。

### private から public にするとき

上のチェックリストのうち、public でだけ要るものをまとめて行います。

- [ ] 構成は新規作成時にしか自動で付かないので、Settings → Code security で org の構成「tamachi-go default」を手動で付ける。
- [ ] Security タブに Report a vulnerability が出るのを確かめる ([SECURITY.md](./SECURITY.md) の報告先です)。
- [ ] 上の手順で `main` のルールセットを作る (private の間は作れません)。
- [ ] fork からの PR のワークフロー実行の承認を上の手順で設定する。
- [ ] 上の手順で `LICENSE` を置き、About の Description・Topics を設定する。
- [ ] org のプロフィール ([profile/README.md](./profile/README.md)) の「プロジェクト」の表に足す。

## ライセンス

[MIT License](./LICENSE)

`profile/square.png` は MIT License の対象外です (ライセンスは [tamachi-go/assets](https://github.com/tamachi-go/assets#ライセンス) を参照)。
