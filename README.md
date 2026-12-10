## .github

orgsの情報をまとめるものです。

## セットアップ

コミット時に [lefthook](https://github.com/evilmartians/lefthook) でステージしたファイルに cSpell をかけます (CI の `cSpell` ワークフローと同じチェック)。lefthook と Node.js (cSpell を `npx` で動かす用) のバージョンは [mise](https://mise.jdx.dev) で `mise.toml` に固定しています。Docker は不要です。

clone 後に一度だけ次を実行してください。

```sh
mise install                   # lefthook・Node.js を入れる
mise exec -- lefthook install  # Git フックを設定
```

## Renovate の共通設定

[renovate-config.json](./renovate-config.json) は org 内のリポジトリで共有する Renovate のプリセットです。各リポジトリの `renovate.json` から次のように読み込みます。

```json
{
  "extends": ["github>tamachi-go/.github:renovate-config"]
}
```

GitHub Actions (`uses:` と `.github/workflows/actions.lock`) の更新は各リポジトリの Dependabot が担当し、それ以外を Renovate が担当します。このリポジトリ自体も `renovate.json` でこのプリセットを読み込み、`mise.toml` のツールを Renovate で更新しています。

## cSpell のワークフローテンプレート

[workflow-templates/cspell.yml](./workflow-templates/cspell.yml) は org のワークフローテンプレートです。各リポジトリの Actions タブ → New workflow から「cSpell」を選ぶと追加できます。あわせて次の 2 ファイルをリポジトリ直下に置いてください。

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
tamachi
```

ワークフローは `actions.lock` で固定しているので、追加後に `gh actions-lock` を実行して `.github/workflows/actions.lock` もコミットしてください。

Dependabot が更新するのは `.github/workflows/` 配下だけです。`.github/workflows/cspell.yml` の Actions が更新されたら、`workflow-templates/cspell.yml` も同じバージョンに手動で揃えてください。`npx --yes cspell@x.y.z` の版は Dependabot も Renovate も更新しないので、cspell-action の版を上げたら、その版が使う cSpell の版に手動で揃えてください。対象は org の各リポジトリで `npx --yes cspell@` を含む箇所すべてです (`lefthook.yml` や docs の手順など。kandogo は `tools/_cspell/package-lock.json` を Renovate が更新するので対象外)。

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
- [ ] [cSpell のワークフローテンプレート](#cspell-のワークフローテンプレート) から `.github/workflows/cspell.yml` を追加し、`cspell.config.yaml`・`project-words.txt` を置く。`gh actions-lock` (初回のみ `gh extension install github/gh-actions-lock`) で `.github/workflows/actions.lock` を生成してコミット (lock は実行時に強制されるので、無いとワークフローが失敗します)。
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

- [ ] 依存がある場合は `renovate.json` で [Renovate の共通設定](#renovate-の共通設定) を読み込む。Renovate アプリは org 全体に入っているので onboarding PR が自動で作られます (先に自前の `renovate.json` をマージするか、PR を閉じる)。
- [ ] `mise.toml` と `lefthook.yml` を置き、コミット時に cSpell をかける ([セットアップ](#セットアップ) とこのリポジトリのファイルをそのまま流用できます)。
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
