#!/usr/bin/env bash
# Usage: tools/relevant-changes_test.sh

set -eu -o pipefail

script=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/relevant-changes.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
count=0
failed=0

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com

git init -q -b main "$work/base"
mkdir -p "$work/base/tools/dir" "$work/base/docs"
seq 100 >"$work/base/tools/dir/run.sh"
echo 1 >"$work/base/mise.toml"
echo 1 >"$work/base/docs/a.md"
git -C "$work/base" add -A
git -C "$work/base" commit -q -m base
base=$(git -C "$work/base" rev-parse HEAD)
# 調べるスクリプトにだけ渡す環境変数 (<名前>=<値>)
inherited=

# check <名前> <終了コード> <標準出力> <base から変えるコマンド> [<引数>...]
# 引数を省くと、base のコミットと tools/dir・mise.toml を渡す
check() {
	local name=$1 want_status=$2 want=$3 change=$4 repo got status=0
	shift 4
	count=$((count + 1))
	repo=$work/$count
	git clone -q "$work/base" "$repo"
	(cd "$repo" && eval "$change" && git add -A && git commit -q --allow-empty -m change)
	[ "$#" -gt 0 ] || set -- origin/main tools/dir mise.toml
	got=$(cd "$repo" && env ${inherited:+"$inherited"} "$BASH" "$script" "$@" 2>"$work/stderr") || status=$?
	if [ "$status" -ne "$want_status" ] || [ "$got" != "$want" ]; then
		failed=$((failed + 1))
		printf 'FAIL: %s\n--- 期待 (終了コード %s)\n%s\n--- 実際 (終了コード %s)\n%s\n%s\n' \
			"$name" "$want_status" "$want" "$status" "$got" "$(cat "$work/stderr")" >&2
	fi
}

yes=relevant=true
no=relevant=false
check '変更なし' 0 "$no" true
check '関係ないファイルだけ' 0 "$no" 'echo 2 >docs/a.md'
check '名前の先頭が同じ別のファイル' 0 "$no" 'echo 2 >mise.toml.md; mkdir tools/dir2; echo 2 >tools/dir2/a'
check '中身を変える' 0 "$yes" 'echo 2 >mise.toml'
check '関係ないファイルも一緒に変える' 0 "$yes" 'echo 2 >docs/a.md; echo 2 >tools/dir/run.sh'
check '足す' 0 "$yes" 'echo 2 >tools/dir/new'
check '日本語の名前のファイルを足す' 0 "$yes" 'echo 2 >tools/dir/設定.json'
check '消す' 0 "$yes" 'rm mise.toml'
check '外へ移す' 0 "$yes" 'git mv tools/dir/run.sh docs/run.sh'
check '中へ移す' 0 "$yes" 'git mv docs/a.md tools/dir/a.md'
check '実行権限だけを変える' 0 "$yes" 'chmod +x tools/dir/run.sh'

inherited=GIT_DIR=$work/base/.git
check '別の clone を指す GIT_DIR を受け継ぐ' 0 "$yes" 'echo 2 >mise.toml' "$base" mise.toml
inherited=

missing=0000000000000000000000000000000000000000
check '存在しない base' 128 '' 'echo 2 >mise.toml' "$missing" mise.toml
check 'base が空' 128 '' 'echo 2 >mise.toml' '' mise.toml
check 'パスを渡さない' 2 '' 'echo 2 >mise.toml' origin/main
check 'base が空で、パスもない' 2 '' true ''

if [ "$failed" -ne 0 ]; then
	echo "$failed 件失敗しました" >&2
	exit 1
fi
echo "$count 件のテストが通りました"
