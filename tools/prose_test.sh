#!/usr/bin/env bash
# Usage: tools/prose_test.sh
#
# Node.js と、npm の依存を取得するネットワークが要る

set -eu -o pipefail

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
script=$here/prose.sh
work=$(CDPATH='' cd -- "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$work"' EXIT
count=0
failed=0

# CI やフックの中で実行しても、外の環境と利用者の設定に左右されないようにする
# mise の shim の node は HOME と cwd で変わるので、先に実体を PATH に入れる。npm がダウンロードしたものは使い回す
PATH=$(cd -- "$here" && node -p 'require("node:path").dirname(process.execPath)'):$PATH
export npm_config_cache=${npm_config_cache:-$HOME/.npm}
for name in ${!GIT_@} ${!PROSE_@}; do
	unset "$name"
done
unset GITHUB_ACTIONS GITHUB_REPOSITORY GH_TOKEN GITHUB_TOKEN COMPARE STUB_STATUS
export HOME=$work/home XDG_CONFIG_HOME=$work/home/.config GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=$work/gitconfig
mkdir -p "$XDG_CONFIG_HOME"
git config --global user.name test
git config --global user.email test@example.com
git config --global init.defaultBranch main
git config --global commit.gpgSign false

# 検査の代わりに、入口から受け取ったものを出力する run.sh のコミットと、実物の run.sh のコミットを用意する
upstream=$work/upstream
git init -q "$upstream"
mkdir -p "$upstream/tools/_textlint" "$upstream/tools/_cspell"
: >"$upstream/tools/_cspell/clean.sh"
git -C "$upstream" add .
git -C "$upstream" commit -qm 'run.sh がない'
echo x >"$upstream/tools/_textlint/x"
git -C "$upstream" add .
git -C "$upstream" commit -qm 'run.sh がない tools/_textlint'
without_run=$(git -C "$upstream" rev-parse HEAD)
cat >"$upstream/tools/_textlint/run.sh" <<'STUB'
[ -f "${0%/*}/../_cspell/clean.sh" ] || exit 9
case $(<"$0") in *$'\r'*) exit 9 ;; esac
echo "args=$#:$* index=${GIT_INDEX_FILE:-} token=${GH_TOKEN:-}${GITHUB_TOKEN:-} pwd=$PWD"
exit "${STUB_STATUS:-0}"
STUB
git -C "$upstream" add .
git -C "$upstream" commit -qm '偽物の run.sh'
stub=$(git -C "$upstream" rev-parse HEAD)
cp "$here"/_textlint/{run.sh,*.ts,*.json,.*.json,prh.yml} "$upstream/tools/_textlint/"
cp "$here/_cspell/clean.sh" "$upstream/tools/_cspell/"
git -C "$upstream" add .
git -C "$upstream" commit -qm '実物の run.sh'
real=$(git -C "$upstream" rev-parse HEAD)

origin=https://github.com/tamachi-go/.github.git
git config --global "url.$upstream.insteadOf" "$origin"

bin=$work/bin
mkdir "$bin" "$work/no-gh" "$work/cwd"
ln -s "$(command -v rm)" "$work/no-gh/rm"
cat >"$bin/gh" <<'GH'
#!/usr/bin/env bash
[ "$*" = "api repos/tamachi-go/.github/compare/$PROSE_SHA...main --jq .status" ] && [ "$GH_TOKEN" = t ] || exit 9
[ "$COMPARE" != error ] || exit 1
echo "$COMPARE"
GH
chmod +x "$bin/gh"

report() {
	failed=$((failed + 1))
	printf 'FAIL: %s\n--- 期待\n%s\n--- 実際\n%s\n' "$1" "$2" "$3" >&2
}

# check <名前> <終了コード> <出力に含まれる文字列> <キャッシュ> [<環境変数>=<値>]... [-- <引数>...]
# bash は実行しているものと同じバージョンを使う (macOS の 3.2 でも試せるように)
check() {
	local name=$1 want_status=$2 want=$3 cache=$4 got status=0
	local vars=()
	shift 4
	count=$((count + 1))
	while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
		vars+=("$1")
		shift
	done
	[ "$#" -eq 0 ] || shift
	got=$(cd "$work/cwd" && env PROSE_URL="$upstream" PROSE_SHA="$stub" PROSE_CACHE_DIR="$work/$cache" \
		${vars[@]+"${vars[@]}"} "$BASH" "$script" "$@" 2>&1) || status=$?
	if [ "$status" -ne "$want_status" ] || [[ $got != *"$want"* ]]; then
		report "$name" "$want_status: $want" "$status: $got"
	fi
}

bad_sha='が 40 桁の小文字の sha ではありません'
check 'sha: 空' 2 "$bad_sha" sha PROSE_SHA=
check 'sha: 39 桁' 2 "$bad_sha" sha PROSE_SHA="${stub%?}"
check 'sha: 40 桁' 0 'args=' sha
check 'sha: 41 桁' 2 "$bad_sha" sha PROSE_SHA="${stub}0"
check 'sha: 大文字' 2 "$bad_sha" sha PROSE_SHA="A${stub#?}"
check 'sha: 16 進数でない' 2 "$bad_sha" sha PROSE_SHA=g000000000000000000000000000000000000000
check 'sha: 存在しない' 2 'を取得できませんでした' sha PROSE_SHA=0000000000000000000000000000000000000000
check 'sha: run.sh がない' 2 'を取得できませんでした' sha PROSE_SHA="$without_run"

check '初回がオフライン' 2 'を取得できませんでした' offline PROSE_URL="$work/none"
check '初回の取得' 0 'args=' offline
check '2 回目はオフラインでも動く' 0 'args=' offline PROSE_URL="$work/none"

check '引数と cwd をそのまま渡す' 0 "args=2:--staged a b index= token= pwd=$work/cwd" sha -- --staged 'a b'
check 'GIT_INDEX_FILE は検査に渡し、トークンは渡さない' 0 'index=.git/i token= ' env \
	GIT_DIR="$work/other" GIT_INDEX_FILE=.git/i GIT_OBJECT_DIRECTORY="$work/other" GH_TOKEN=t GITHUB_TOKEN=t
count=$((count + 1))
[ ! -e "$work/other" ] || report '受け継いだ GIT_* の指す場所に書かない' '何もない' "$(ls "$work/other")"
for status in 0 1 2; do
	check "run.sh の終了コード $status" "$status" 'args=' sha STUB_STATUS="$status"
done

mkdir -p "$work/broken/$stub" "$work/link" "$work/file"
ln -s none "$work/link/$stub"
: >"$work/file/$stub"
: >"$work/not-dir"
check 'キャッシュを作れない' 2 'にキャッシュを作れません' not-dir
check 'キャッシュの sha に run.sh がない' 2 'を消して実行し直してください' broken
check 'キャッシュの sha が壊れた symlink' 0 'args=' link
check 'キャッシュの sha がファイル' 0 'args=' file

mkdir -p "$work/read-only/tmp" "$work/bad-rm"
chmod 500 "$work/read-only/tmp"
check 'キャッシュに書き込めない' 2 'mktemp: ' read-only
printf '#!/bin/sh\necho "偽物の rm の失敗" >&2\nexit 1\n' >"$work/bad-rm/rm"
chmod +x "$work/bad-rm/rm"
check '失敗のあと、一時ディレクトリも消せない' 2 '偽物の rm の失敗' bad-rm-cache PROSE_URL="$work/none" PATH="$work/bad-rm:$PATH"

echo '* text eol=crlf' >"$work/attributes"
check '利用者の core.autocrlf' 0 'args=' autocrlf GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.autocrlf GIT_CONFIG_VALUE_0=true
check '利用者の core.attributesFile' 0 'args=' attributes-file \
	GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.attributesFile GIT_CONFIG_VALUE_0="$work/attributes"

ci=(GITHUB_ACTIONS=true GITHUB_REPOSITORY=someone/repo PROSE_URL="$origin" GH_TOKEN=t PATH="$bin:$PATH")
check 'CI: ahead' 0 'token= ' ci "${ci[@]}" COMPARE=ahead
check 'CI: identical' 0 'token= ' ci "${ci[@]}" COMPARE=identical
check 'CI: behind' 2 'main にないコミットです (compare: behind)' ci "${ci[@]}" COMPARE=behind
check 'CI: diverged' 2 'main にないコミットです (compare: diverged)' ci "${ci[@]}" COMPARE=diverged
check 'CI: 空の応答' 2 'main にないコミットです (compare: )' ci "${ci[@]}" COMPARE=
check 'CI: gh の失敗' 2 'と比べられませんでした' ci "${ci[@]}" COMPARE=error
check 'CI: PROSE_URL を替える' 2 'から替えられません' ci "${ci[@]}" COMPARE=ahead PROSE_URL="$upstream"
check 'CI: gh がない' 2 'を確認する gh がありません' ci "${ci[@]}" PATH="$work/no-gh"
check 'CI: tamachi-go/.github では確認しない' 0 'args=' ci "${ci[@]}" COMPARE=error GITHUB_REPOSITORY=tamachi-go/.github PROSE_URL="$upstream"

# clean.sh に消されないよう、使うたびに時刻を進める
count=$((count + 1))
touch -t 200001010000 "$work/sha/$stub"
check '古い sha を使う' 0 'args=' sha
[ -n "$(find "$work/sha/$stub" -maxdepth 0 -mtime -1)" ] || report '使った sha の時刻を進める' '今の時刻' "$(ls -ld "$work/sha/$stub")"

# 展開を遅らせ、作りかけを読む実装なら必ず失敗するようにする
mkdir "$work/slow"
cat >"$work/slow/tar" <<TAR
#!/usr/bin/env bash
sleep 1
exec "$(command -v tar)" "\$@"
TAR
chmod +x "$work/slow/tar"
count=$((count + 1))
running=()
for i in 1 2 3 4; do
	PROSE_URL=$upstream PROSE_SHA=$stub PROSE_CACHE_DIR=$work/parallel PATH=$work/slow:$PATH \
		"$BASH" "$script" >"$work/parallel-$i" 2>&1 &
	running+=("$!")
	sleep 0.2
done
for i in 1 2 3 4; do
	status=0
	wait "${running[i - 1]}" || status=$?
	[ "$status" -eq 0 ] || report "同時に実行 ($i)" 0 "$status: $(cat "$work/parallel-$i")"
done
got=$(cd "$work/parallel" && find . -mindepth 1 -maxdepth 2 | sort)
want=$(printf '%s\n' "./$stub" "./$stub/tools" ./tmp | sort)
[ "$got" = "$want" ] || report '同時に実行したあとのキャッシュ' "$want" "$got"

# <sha>/ がないと判断した直後に、別のプロセスが公開した状態を作る
mkdir "$work/publish"
cat >"$work/publish/rm" <<RM
#!/usr/bin/env bash
if [ "\$*" = "-f $work/published/$stub" ]; then
	cp -R "$work/sha/$stub" "$work/published/$stub"
fi
exec "$(command -v rm)" "\$@"
RM
chmod +x "$work/publish/rm"
check '取得の直前に別のプロセスが公開' 0 'args=' published PATH="$work/publish:$PATH"
count=$((count + 1))
got=$(ls "$work/published/$stub")
[ "$got" = tools ] || report '取得の直前に公開されたあとのキャッシュ' tools "$got"

# 写した先の辞書に語を足さなくても、cSpell で指摘されないようにする
count=$((count + 1))
copied=$work/copied
git init -q "$copied"
mkdir -p "$copied/tools" "$copied/.github/workflows"
cp "$script" "$copied/tools/"
cp "$here/../workflow-templates/prose.yml" "$copied/.github/workflows/"
echo "version: '0.2'" >"$copied/cspell.config.yaml"
status=0
got=$(cd "$copied" && SPELL_CACHE_DIR=$work/spell "$BASH" "$here/_cspell/run.sh" tools/prose.sh .github/workflows/prose.yml 2>&1) || status=$?
[ "$status" -eq 0 ] && [[ $got == *'Files checked: 2, Issues found: 0 '* ]] ||
	report '写すファイルの cSpell' '0: Files checked: 2, Issues found: 0' "$status: $got"

good='手元でコマンドを実行する。'
bad='手元でコマンドを流す。'
finding='a.md:1: 流す => 実行する'

# check_commit <名前> <指摘の有無 (1・0)> <コミットするコマンド>
# a.md・b.md をコミットしたリポジトリで、実際のフックから検査する
check_commit() {
	local name=$1 want=$2 command=$3 got status=0 repo
	count=$((count + 1))
	repo=$work/repo-$count
	git init -q "$repo"
	mkdir "$repo/tools" "$repo/sub"
	cp "$script" "$repo/tools/"
	echo "$good" | tee "$repo/a.md" "$repo/b.md" >"$repo/sub/c.md"
	git -C "$repo" add .
	git -C "$repo" commit -qm init
	cat >"$repo/.git/hooks/pre-commit" <<HOOK
#!/bin/sh
PROSE_URL='$upstream' PROSE_SHA=$real PROSE_CACHE_DIR='$work/real' exec '$BASH' tools/prose.sh --staged
HOOK
	chmod +x "$repo/.git/hooks/pre-commit"
	# フックの中で取得するところから試す。npm の依存は使い回す
	rm -rf "${work:?}/real/$real"
	got=$(cd "$repo" && good=$good bad=$bad "$BASH" -euc "$command" 2>&1) || status=$?
	if [ "$want" -eq 1 ]; then
		[ "$status" -eq 1 ] && [[ $got == *"$finding"* ]] || report "$name" "1: $finding" "$status: $got"
	else
		[ "$status" -eq 0 ] && [[ $got == *'指摘は 0 件です'* ]] || report "$name" '0: 指摘は 0 件です' "$status: $got"
	fi
}

# shellcheck disable=SC2016 # $good・$bad は check_commit の中で展開する
{
	check_commit 'git commit' 1 'echo "$bad" >a.md; git add a.md; git commit -m x'
	check_commit 'git commit: 指摘なし' 0 'echo "$good$good" >a.md; git add a.md; git commit -m x'
	check_commit 'git commit: ステージしていない指摘は見ない' 0 'echo "$good$good" >b.md; git add b.md; echo "$bad" >a.md; git commit -m x'
	check_commit 'git commit -a' 1 'echo "$bad" >a.md; git commit -am x'
	check_commit 'git commit -a: サブディレクトリから' 1 'echo "$bad" >a.md; cd sub; git commit -am x'
	check_commit 'git commit <path>' 1 'echo "$bad" >a.md; git commit -m x a.md'
	check_commit 'git commit <path>: 指定しないファイルの指摘は見ない' 0 'echo "$bad" >a.md; git add a.md; echo "$good$good" >b.md; git commit -m x b.md'
	check_commit 'linked worktree: git commit' 1 'git worktree add -q wt; cd wt; echo "$bad" >a.md; git add a.md; git commit -m x'
	check_commit 'linked worktree: git commit -a' 1 'git worktree add -q wt; cd wt; echo "$bad" >a.md; git commit -am x'
	check_commit 'linked worktree: git commit <path>' 1 'git worktree add -q wt; cd wt; echo "$bad" >a.md; git commit -m x a.md'
}

if [ "$failed" -ne 0 ]; then
	echo "$count 件のうち $failed 件が失敗しました" >&2
	exit 1
fi
echo "$count 件すべて通りました"
