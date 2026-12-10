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

手元でリポジトリ全体を見るときは `mise run spell`、ファイルを指定するときは `mise run spell -- <files>` をリポジトリ直下で実行します (ファイルはリポジトリ直下からのパスで渡します。サブディレクトリからの相対パスは、直下に同じ名前のファイルがあればそちらを見て、なければ 0 files のまま通ります)。引数なしのときは `git ls-files` の一覧で追跡しているファイルだけを見ます。中身は作業ツリーから読むので、コミットしていない変更や手元で消したファイルがあると CI と結果が変わります。まだ `git add` していない新しいファイルは見ないので、ファイルを指定するか `git add` してから流してください。`mise run spell` は初回と `tools/_cspell` の `package.json`・`package-lock.json` が更新されたとき (checkout などで時刻だけが変わったときも) だけ、先に `npm ci` で `tools/_cspell/node_modules` を作ります。`node_modules` が途中で壊れて毎回失敗するときは `mise run --force spell:deps` で作り直してください。

## Renovate の共通設定

[renovate-config.json](./renovate-config.json) は org 内のリポジトリで共有する Renovate のプリセットです。各リポジトリの `renovate.json` から次のように読み込みます。

```json
{
  "extends": ["github>tamachi-go/.github:renovate-config"]
}
```

GitHub Actions (`uses:` と `.github/workflows/actions.lock`) の更新は各リポジトリの Dependabot が担当し、それ以外を Renovate が担当します。例外として、`jdx/mise-action` の `with: version` (mise 本体の版) は Dependabot が上げないので、このプリセットで Renovate に上げさせています (`.github/workflows/` と `workflow-templates/` の両方)。このリポジトリ自体も `renovate.json` でこのプリセットを読み込み、`mise.toml` のツール、`tools/_cspell` の cSpell (`package.json` と `package-lock.json`)、mise-action の `with: version` を Renovate で更新しています。

## cSpell のワークフローテンプレート

[workflow-templates/cspell.yml](./workflow-templates/cspell.yml) は org のワークフローテンプレートです。各リポジトリの Actions タブ → New workflow から「cSpell」を選ぶと追加できます。ワークフローは [mise-action](https://github.com/jdx/mise-action) で `mise run spell` を流すので、あわせて次のファイルを置いてください。

- このリポジトリの `mise.toml` (`[tools]` の lefthook・node、`[tasks]` の `spell:deps`・`spell`)、`lefthook.yml`、`tools/_cspell` の `package.json`・`package-lock.json`・`spell.sh` をそのまま流用します (`spell.sh` は `mise run spell` の中身で、ファイルの選び方とその理由はこのスクリプトのコメントにあります。タスクは `bash` で呼ぶので、実行権限は要りません)。Renovate は lock を作り直すとき npm に `--before` を渡すので、間接依存も公開から 7 日たった版になります (待ち期間なしで出すセキュリティ修正と、既存の lock に新しすぎる版があって `--before` が失敗したときの `--before` なしの再試行を除く)。手元で lock を作り直すときは `tools/_cspell` の `node_modules` と `package-lock.json` を両方消してから `cd tools/_cspell && mise exec -- npm install --ignore-scripts --no-audit --no-fund --min-release-age=7` を実行してください (残っていると作り直しません。`--min-release-age` は npm 11.10.0 から。mise の Node.js に付く npm で使えます)。
- 今まで CI は変わったファイルしか見ていなかったので、移したら一度 `mise run spell` で全体を見て、出た単語を直すか `project-words.txt` に足します。
- slide のように自分の `package.json` と `.node-version` を持つ Node.js のリポジトリは例外で、`tools/_cspell` を置かずに自分の devDependencies に cSpell を入れ、`spell` タスクはそのリポジトリの node と `node_modules` の cspell を使います (`[tools]` の node も置きません)。`tools/_cspell/spell.sh` は `scripts/spell.sh` などに中身を変えずに写し、`spell` タスクを `run = "bash scripts/spell.sh"` と `env = { SPELL_CSPELL = "node_modules/.bin/cspell" }` にします (スクリプトは `SPELL_CSPELL` で cspell のパスを替えられます)。`spell:deps` は置かないので、`spell` の `depends` はそのリポジトリの依存を入れるタスク (slide なら `pnpm install --frozen-lockfile`) に替えます (残すと `task not found: spell:deps` で止まります)。CI では mise-action だけでは pnpm が入らないので、pnpm も入れてください。
- `.gitignore` に `/tools/_cspell/node_modules/` を足します。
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

Dependabot が更新するのは `.github/workflows/` 配下だけです。`.github/workflows/cspell.yml` の Actions が更新されたら、`workflow-templates/cspell.yml` も同じバージョンに手動で揃えてください。mise-action の `with: version` は Renovate が `.github/workflows/` と `workflow-templates/` を一緒に上げます。`tools/_cspell` に移したリポジトリでは、cSpell の版を Renovate の npm manager が (共通設定の待ち期間 7 日を過ぎてから) 上げ、lefthook と CI はどちらもその版を使うので、cSpell の版を手で揃える箇所はありません。まだ移していないリポジトリ (lefthook や docs の手順で `npx --yes cspell@x.y.z` を使い、CI で cspell-action を使っているもの) では、npx の版は Dependabot も Renovate も上げないので、cspell-action の版を上げたら、その版が使う cSpell の版に手で揃えてください。

## 新しく作る・公開するリポジトリのチェックリスト

リポジトリの設定は org から引き継がれないので、作成後に下のとおりに設定します。

- [ ] Settings → General → Pull Requests
  - Allow squash merging だけ ON (Default commit message は「Pull request title and commit details」)、merge commit と rebase merging は OFF
  - Always suggest updating pull request branches を ON
  - Automatically delete head branches を ON
- [ ] public の場合は `main` をルールセットで守る。Settings → Rules → Rulesets → New branch ruleset で、Enforcement status を Active、Target branches に Include default branch を追加し、Bypass list は空のままにして (管理者も `main` に直接 push できないようにするため)、次を ON にします。Free プランなので private リポジトリではルールセットもブランチ保護も使えません (lefthook と CI で守り、CI が通ってからマージします)。
  - Restrict deletions と Block force pushes
  - Require a pull request before merging (Required approvals は 0、Allowed merge methods は Squash だけ)
  - Require status checks to pass に各リポジトリの CI のジョブを追加し (例: slide は `cspell` と `build`、.github は `cspell`、kandogo は `ci-ok` と `cspell`)、Require branches to be up to date before merging を ON にします。必須チェックの候補はワークフローが一度実行されるまで出ないので、下の cSpell を追加して CI を回してから設定します。
- [ ] Code security
  - public: org の構成「tamachi-go default」が新規 public リポジトリに自動で適用されます (Dependabot alerts・secret scanning・push protection・Private vulnerability reporting)。
  - private: GitHub Advanced Security ベースの org 構成を使えないため、Settings → Code security で Dependabot alerts を手動で ON にします。Dependabot security updates は OFF のままにします (修正 PR は Renovate が出すため)。
- [ ] [cSpell のワークフローテンプレート](#cspell-のワークフローテンプレート) から `.github/workflows/cspell.yml` を追加し、`mise.toml`・`lefthook.yml`・`tools/_cspell`・`.gitignore` の行・`cspell.config.yaml`・`project-words.txt` を置く。`gh actions-lock` (初回のみ `gh extension install github/gh-actions-lock`) で `.github/workflows/actions.lock` を生成してコミット (lock は実行時に強制されるので、無いとワークフローが失敗します)。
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

- [ ] `renovate.json` で [Renovate の共通設定](#renovate-の共通設定) を読み込む (`tools/_cspell` の cSpell と `mise.toml` のツールを更新するため)。Renovate アプリは org 全体に入っているので onboarding PR が自動で作られます (先に自前の `renovate.json` をマージするか、PR を閉じる)。
- [ ] `mise exec -- lefthook install` を実行し、コミット時に cSpell がかかることを確かめる ([セットアップ](#セットアップ) を参照)。
- [ ] public の場合は `LICENSE` (MIT) を置き、README のライセンス欄で第三者の素材 (ロゴ・画像など) を対象外と明記する ([slide](https://github.com/tamachi-go/slide#ライセンス) や下記を参照)。画像だけを置く [assets](https://github.com/tamachi-go/assets#ライセンス) は例外で MIT ではなく、tamachi.go の改変部分は CC0 1.0 (Go Gopher のデザインは CC BY 4.0) です。
- [ ] public の場合は Settings → Actions → General → Approval for running fork pull request workflows from contributors を Require approval for all external contributors にし、fork からの PR のワークフロー実行に承認を求める。
- [ ] About の Description・Topics を設定する (public では必須、Website は任意)。

### private から public にするとき

上のチェックリストのうち、public でだけ要るものをまとめて行います。

- [ ] 構成は新規作成時にしか自動で付かないので、Settings → Code security で org の構成「tamachi-go default」を手動で付ける。
- [ ] Security タブに Report a vulnerability が出るのを確かめる ([SECURITY.md](./SECURITY.md) の報告先です)。
- [ ] 上の手順で `main` のルールセットを作る (private の間は作れません)。
- [ ] fork からの PR のワークフロー実行の承認を上の手順で設定する。
- [ ] 上の手順で `LICENSE` を置き、About の Description・Topics を設定する。

## ライセンス

[MIT License](./LICENSE)

`profile/square.png` は MIT License の対象外です (ライセンスは [tamachi-go/assets](https://github.com/tamachi-go/assets#ライセンス) を参照)。
