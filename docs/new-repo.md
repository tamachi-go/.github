# 新しく作る・公開するリポジトリのチェックリスト

リポジトリの設定は org から引き継がれないので、作成後に下のとおりに設定します。

- [ ] Settings → General → Pull Requests
  - Allow squash merging だけ ON (Default commit message は「Pull request title and commit details」)、merge commit と rebase merging は OFF
  - Always suggest updating pull request branches を ON
  - Automatically delete head branches を ON
- [ ] public の場合は `main` をルールセットで守る。Settings → Rules → Rulesets → New branch ruleset で、Enforcement status を Active、Target branches に Include default branch を追加し、Bypass list は空のままにして (管理者も `main` に直接 push できないようにするため)、次を ON にします。Free プランなので private リポジトリではルールセットもブランチ保護も使えません (lefthook と CI で守り、CI が通ってからマージします)。
  - Restrict deletions と Block force pushes
  - Require a pull request before merging (Required approvals は 0、Allowed merge methods は Squash だけ)
  - Require status checks to pass に各リポジトリの CI のジョブを追加します。Require branches to be up to date before merging も ON にします。必須チェックの候補はワークフローが一度実行されるまで出ないので、下の cSpell と textlint を追加して CI を回してから設定します。`prose` を必須にするのは、textlint を入れたリポジトリだけです。今の必須チェックは次のとおりです。
    - 共通: `cspell` と、textlint を入れたリポジトリの `prose`
    - kandogo・tinygo-packages-driver: 共通のものと `ci-ok`
    - slide: 共通のものと `build`
    - .github: 共通のものと `cspell-consumers`・`Test the prose checker`・`Test the prose comparison and check consumer lists`・`Test the copied script checker`・`Test the relevant change detection`・`Check this repository`・`Test the repo checker`
- [ ] Code security
  - public: org の構成「tamachi-go default」が新規 public リポジトリに自動で適用されます (Dependabot alerts・secret scanning・push protection・Private vulnerability reporting)。
  - private: GitHub Advanced Security ベースの org 構成を使えないため、Settings → Code security で Dependabot alerts を手動で ON にします。Dependabot security updates は OFF のままにします (修正 PR は Renovate が出すため)。
- [ ] [cSpell のワークフローテンプレート](./cspell.md#cspell-のワークフローテンプレート) から `.github/workflows/cspell.yml` を追加し、`tools/spell.sh`・`mise.toml`・`lefthook.yml`・`cspell.config.yaml`・`project-words.txt` を置く。public の場合は、tamachi-go/.github の [cspell-consumers.yml](../.github/workflows/cspell-consumers.yml) と、同じ一覧を持つほかのワークフローにも足す。一部のワークフローにだけ足すと、tamachi-go/.github の CI が落ちます。どれにも足さなければ検出できません。`gh actions-lock` (初回のみ `gh extension install github/gh-actions-lock`) で `.github/workflows/actions.lock` を生成してコミット (lock は実行時に強制されるので、無いとワークフローが失敗します)。
- [ ] 日本語の Markdown を置く場合は、[textlint の検査](./textlint.md#ほかのリポジトリで使う) を入れる。`.github/workflows/prose.yml` と `tools/prose.sh` を置き、`mise.toml` と `lefthook.yml` に足します。
- [ ] [リポジトリの検査](./repo-check.md#各リポジトリへの入れ方) を入れる。JavaScript の混入と、lint・formatter の入れ忘れを CI で検出します。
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

- [ ] `renovate.json` で [Renovate の共通設定](./renovate.md) を読み込む (`mise.toml` のツールを更新するため。cSpell は tamachi-go/.github で上げます)。Renovate アプリは org 全体に入っているので onboarding PR が自動で作られます (先に自前の `renovate.json` をマージするか、PR を閉じる)。
- [ ] `mise exec -- lefthook install` を実行し、コミット時に cSpell がかかることを確かめる ([セットアップ](../README.md#セットアップ) を参照)。
- [ ] public の場合は `LICENSE` (MIT) を置き、README のライセンス欄で第三者の素材 (ロゴ・画像など) を対象外と明記する ([slide](https://github.com/tamachi-go/slide#ライセンス) や tamachi-go/.github の [README](../README.md#ライセンス) を参照)。画像だけを置く [assets](https://github.com/tamachi-go/assets#ライセンス) は例外で MIT ではなく、tamachi.go の改変部分は CC0 1.0 (Go Gopher のデザインは CC BY 4.0) です。
- [ ] public の場合は Settings → Actions → General → Approval for running fork pull request workflows from contributors を Require approval for all external contributors にし、fork からの PR のワークフロー実行に承認を求める。
- [ ] About の Description・Topics を設定する (public では必須、Website は任意)。
- [ ] public の場合は org のプロフィール ([profile/README.md](../profile/README.md)) の「プロジェクト」の表に足す。

## private から public にするとき

上のチェックリストのうち、public でだけ要るものをまとめて行います。

- [ ] 構成は新規作成時にしか自動で付かないので、Settings → Code security で org の構成「tamachi-go default」を手動で付ける。
- [ ] Security タブに Report a vulnerability が出るのを確かめる ([SECURITY.md](../SECURITY.md) の報告先です)。
- [ ] 上の手順で `main` のルールセットを作る (private の間は作れません)。
- [ ] fork からの PR のワークフロー実行の承認を上の手順で設定する。
- [ ] 上の手順で `LICENSE` を置き、About の Description・Topics を設定する。
- [ ] tamachi-go/.github の [cspell-consumers.yml](../.github/workflows/cspell-consumers.yml) と、同じ一覧を持つほかのワークフローに足す。一部のワークフローにだけ足すと、CI が落ちます。どれにも足さなければ検出できません。足すのは public にした後です。private の間は読めず、必須チェックの `cspell-consumers` が落ちます。
- [ ] org のプロフィール ([profile/README.md](../profile/README.md)) の「プロジェクト」の表に足す。
