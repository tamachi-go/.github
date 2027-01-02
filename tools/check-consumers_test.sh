#!/usr/bin/env bash
# Usage: tools/check-consumers_test.sh

set -eu -o pipefail

script=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/check-consumers.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
count=0
failed=0

# workflow <checkout するリポジトリ> <使うリポジトリ>: 名前は空白で区切る
workflow() {
	local name
	echo 'steps:'
	for name in $1; do
		printf '  - uses: actions/checkout@v1\n    with:\n      repository: tamachi-go/%s\n      path: consumers/%s\n' "$name" "$name"
	done
	printf '  - run: bash x.sh'
	for name in $2; do printf ' consumers/%s' "$name"; done
	echo
}

# check <名前> <終了コード> <出力> [<ファイル名> <中身>]...
check() {
	local name=$1 want_status=$2 want=$3 dir got status=0
	shift 3
	count=$((count + 1))
	dir=$work/$count/.github/workflows
	mkdir -p "$dir"
	while [ "$#" -gt 0 ]; do
		printf '%s\n' "$2" >"$dir/$1"
		shift 2
	done
	got=$("$BASH" "$script" "$work/$count" 2>&1) || status=$?
	if [ "$status" -ne "$want_status" ] || [ "$got" != "$want" ]; then
		failed=$((failed + 1))
		printf 'FAIL: %s\n--- 期待 (終了コード %s)\n%s\n--- 実際 (終了コード %s)\n%s\n' "$name" "$want_status" "$want" "$status" "$got" >&2
	fi
}

ok='リポジトリの一覧は、どのワークフローでも同じです'
none='tamachi-go のリポジトリを checkout するワークフローが見つかりません'
fix='がありません。一覧を持つすべてのワークフローで揃えてください'
no_checkout() { echo ".github/workflows/$1: checkout に $2 $fix"; }
no_use() { echo ".github/workflows/$1: consumers/ を使う側 に $2 $fix"; }
ab=$(workflow 'a b-c.d' 'a b-c.d')
a=$(workflow a a)
steps=$(workflow 'a b-c.d' '')$'\n  - working-directory: consumers/b-c.d\n  - working-directory: consumers/a\n  - working-directory: consumers/a'

check '同じ一覧' 0 "$ok" x.yml "$ab" y.yaml "$ab" z.yml "$(workflow 'b-c.d a' 'b-c.d a')"
check 'working-directory で使う' 0 "$ok" x.yml "$ab" y.yml "$steps"
check '引用符と末尾のコメント' 0 "$ok" x.yml "$a" y.yml $'repository: "tamachi-go/a" # x\nrun: consumers/a' z.yml $'repository: \'tamachi-go/a\'\nrun: consumers/a'
check '一覧を持たないワークフローは見ない' 0 "$ok" x.yml "$a" y.yml $'steps:\n  - uses: actions/checkout@v1\n    with:\n      repository: other/b'
check '片方のワークフローだけに足した' 1 "$(no_checkout y.yml b-c.d)"$'\n'"$(no_use y.yml b-c.d)" x.yml "$ab" y.yml "$a"
check '3 つのうち .yaml の 1 つだけにない' 1 "$(no_checkout z.yaml b-c.d)"$'\n'"$(no_use z.yaml b-c.d)" x.yml "$ab" y.yml "$ab" z.yaml "$a"
check 'checkout だけに足した' 1 "$(no_use x.yml b)" x.yml "$(workflow 'a b' a)"
check '引数だけに足した' 1 "$(no_checkout x.yml b)" x.yml "$(workflow a 'a b')"
check 'コメントアウトした checkout と引数は数えない' 1 "$(no_checkout y.yml b)"$'\n'"$(no_use y.yml b)" \
	x.yml "$(workflow 'a b' 'a b')" y.yml "$a"$'\n    # repository: tamachi-go/b\n    # consumers/b'
unreadable() { echo ".github/workflows/$1: リポジトリの名前を読めません。変数を使わずに書いてください: $2"; }
# shellcheck disable=SC2016 # ワークフローの式
matrix='${{ matrix.repo }}'
check 'flow mapping の名前' 0 "$ok" x.yml "$a" y.yml $'with: {repository: tamachi-go/a, path: x}\nwith: {repository: "tamachi-go/a"}\nrun: consumers/a'
check '名前が変数' 1 "$(unreadable y.yml:3 "repository: tamachi-go/$matrix")" x.yml "$a" y.yml $'steps:\n  with:\n    repository: tamachi-go/'"$matrix"$'\n    path: consumers/a'
check '名前が引用符の中の変数' 1 "$(unreadable x.yml:1 "repository: \"tamachi-go/$matrix\"")" x.yml "repository: \"tamachi-go/$matrix\""
check '名前の途中から変数' 1 "$(unreadable x.yml:1 "repository: tamachi-go/a-$matrix")" x.yml "repository: tamachi-go/a-$matrix"
check '名前がない' 1 "$(unreadable x.yml:1 'repository: tamachi-go/')" x.yml 'repository: tamachi-go/'
check 'コメントアウトした変数の名前は見ない' 0 "$ok" x.yml "$a"$'\n    # repository: tamachi-go/'"$matrix"
check '一覧を持つワークフローがない' 1 "$none" x.yml 'steps:'
check 'ワークフローがない' 1 "$none"

if [ "$failed" -ne 0 ]; then
	echo "$count 件のうち $failed 件が失敗しました" >&2
	exit 1
fi
echo "$count 件すべて通りました"
