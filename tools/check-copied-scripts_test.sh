#!/usr/bin/env bash
# Usage: tools/check-copied-scripts_test.sh

set -eu -o pipefail

tools=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
count=0
failed=0

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GITHUB_STEP_SUMMARY
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com

mkdir -p "$work/root/tools"
cp -f "$tools/check-copied-scripts.sh" "$work/root/tools/"
echo spell >"$work/root/tools/spell.sh"
echo prose >"$work/root/tools/prose.sh"

# repo <名前> <用意するコマンド>: tools/ の中でコマンドを実行してコミットする
repo() {
	git init -q -b main "$work/$1"
	mkdir "$work/$1/tools"
	(cd "$work/$1/tools" && eval "$2")
	git -C "$work/$1" add -A
	git -C "$work/$1" commit -q --allow-empty -m x
}
repo same 'echo spell >spell.sh; echo prose >prose.sh'
repo executable 'echo spell >spell.sh; echo prose >prose.sh; chmod +x spell.sh'
repo no-prose 'echo spell >spell.sh'
repo no-spell 'echo prose >prose.sh'
repo neither :
repo old-spell 'echo old >spell.sh; echo prose >prose.sh'
repo old-prose 'echo spell >spell.sh; echo old >prose.sh'
repo old-both 'echo old >spell.sh; echo old >prose.sh'
repo newline 'printf spell >spell.sh; echo prose >prose.sh'
repo symlink 'ln -s ../../root/tools/spell.sh spell.sh; echo prose >prose.sh'
repo directory 'mkdir spell.sh; echo spell >spell.sh/spell.sh; echo prose >prose.sh'
repo uncommitted 'echo spell >spell.sh; echo prose >prose.sh'
echo old >"$work/uncommitted/tools/spell.sh"
git init -q -b main "$work/empty"

# check <名前> <終了コード> <出力> [<引数>...]
check() {
	local name=$1 want_status=$2 want=$3 got summary status=0
	shift 3
	count=$((count + 1))
	rm -f "$work/summary"
	got=$(cd "$work" && GITHUB_STEP_SUMMARY="$work/summary" "$BASH" root/tools/check-copied-scripts.sh "$@" 2>"$work/stderr") || status=$?
	summary=$(sed -n 's/^- //p' "$work/summary" 2>/dev/null) || summary=
	if [ "$status" -ne "$want_status" ] || [ "$got" != "$want" ] || [ "$summary" != "$(grep -v '^::' <<<"$want")" ]; then
		failed=$((failed + 1))
		printf 'FAIL: %s\n--- 期待 (終了コード %s)\n%s\n--- 実際 (終了コード %s)\n%s\n%s\n--- summary\n%s\n' \
			"$name" "$want_status" "$want" "$status" "$got" "$(cat "$work/stderr")" "$summary" >&2
	fi
}

same='は同じです'
differ='が違います'
skip='はまだないので飛ばします'
# lines <リポジトリ> <spell.sh の結果> <prose.sh の結果>
lines() { printf '%s: tools/spell.sh %s\n%s: tools/prose.sh %s\n' "$1" "$2" "$1" "$3"; }
none='を調べられませんでした'

check '同じ' 0 "$(lines same $same $same)" same
check '実行権限だけ違う' 0 "$(lines executable $same $same)" executable
check 'prose.sh がまだない' 0 "$(lines no-prose $same $skip)" no-prose
check 'spell.sh がない' 1 "$(lines no-spell がありません $same)" no-spell
check 'どちらもない' 1 "$(lines neither がありません $skip)" neither
check 'spell.sh が違う' 1 "$(lines old-spell $differ $same)" old-spell
check 'prose.sh が違う' 1 "$(lines old-prose $same $differ)" old-prose
check '末尾の改行だけ違う' 1 "$(lines newline $differ $same)" newline
check '元を指す symlink' 1 "$(lines symlink $differ $same)" symlink
check 'ディレクトリ' 1 "$(lines directory $differ $same)" directory
check 'コミットしていない変更は見ない' 0 "$(lines uncommitted $same $same)" uncommitted
check '複数のリポジトリ' 1 "$(lines old-both $differ $differ && lines same $same $same)" old-both same
GIT_DIR="$work/same/.git" check '別のリポジトリを指す GIT_DIR を受け継ぐ' 1 "$(lines old-spell $differ $same)" old-spell

message='各リポジトリのスクリプトのうち 2 個が、このリポジトリのものと違うか、ありません。このリポジトリのものを、変えずに写してください'
check '--warn: 同じ' 0 "$(lines same $same $same)" --warn same
check '--warn: 違う' 0 "$(lines old-both $differ $differ && echo "::warning::$message")" --warn old-both

check 'ないリポジトリ' 2 "$(lines missing $none $none && lines same $same $same)" missing same
check '--warn でも、調べられなければ落とす' 2 "$(lines missing $none $none)" --warn missing
check '違うものと、調べられないもの' 2 "$(lines missing $none $none && lines old-spell $differ $same)" missing old-spell
check 'コミットがない' 2 "$(lines empty $none $none)" empty
check '引数なし' 2 ''
check '--warn だけ' 2 '' --warn

if [ "$failed" -ne 0 ]; then
	echo "$failed 件失敗しました" >&2
	exit 1
fi
echo "$count 件のテストが通りました"
