#!/usr/bin/env bash
# Usage: tools/compare-prose_test.sh
#
# tools/_textlint/run.sh を、検査するリポジトリに置いた出力と終了コードをそのまま返す偽物に置き換え、ネットワークを使わずに比較と表示だけを試す

set -eu -o pipefail

tools=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
count=0
failed=0

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GITHUB_ACTIONS GITHUB_STEP_SUMMARY
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com

# 比べる元は main のコミット、比べる先はコミットしていない作業ツリーの tools/_textlint
root=$work/root
mkdir -p "$root/tools/_textlint" "$root/tools/_cspell" "$work/shim" "$work/real"
cp -f "$tools/compare-prose.sh" "$root/tools/"
: >"$root/tools/_cspell/clean.sh"
echo before >"$root/tools/_textlint/side"
cat >"$root/tools/_textlint/run.sh" <<'FAKE'
[ "$*" = --all ] || exit 9
[ "$(command -v node)" = "$REAL_NODE" ] || exit 9
side=$(cat "$(dirname -- "$0")/side")
cat "$side"
exit "$(cat "$side.status")"
FAKE
git init -q -b main "$root"
git -C "$root" add -A
git -C "$root" commit -q -m base
echo after >"$root/tools/_textlint/side"

export REAL_NODE=$work/real/node
printf '#!/bin/sh\necho "%s"\n' "$REAL_NODE" >"$work/shim/node"
printf '#!/bin/sh\nexit 9\n' >"$REAL_NODE"
chmod +x "$work/shim/node" "$REAL_NODE"

# output <指摘> [<ファイル数>]: prose.ts と同じ形の出力にする
output() {
	local lines
	lines=$(printf '%s' "$1" | awk 'END { print NR }')
	printf '%s' "$1"
	echo "prose: ${2:-2} ファイルを検査し、指摘は $lines 件です"
	[ "$lines" -eq 0 ] || echo 'prose: 直し方'
}

# repo <名前> <前の終了コード> <前の出力> <後の終了コード> <後の出力>
repo() {
	git init -q -b main "$work/$1"
	echo "$2" >"$work/$1/before.status"
	printf '%s\n' "$3" >"$work/$1/before"
	echo "$4" >"$work/$1/after.status"
	printf '%s\n' "$5" >"$work/$1/after"
}

report() {
	failed=$((failed + 1))
	printf 'FAIL: %s\n--- 期待\n%s\n--- 実際\n%s\n' "$1" "$2" "$3" >&2
}

# run [<環境変数>=<値>]... -- <引数>...: 結果を status・stdout・stderr・summary に入れる
run() {
	local vars=()
	while [ "$1" != -- ]; do
		vars+=("$1")
		shift
	done
	shift
	rm -f "$work/summary"
	status=0
	(cd "$work" && env PATH="$work/shim:$PATH" GITHUB_STEP_SUMMARY="$work/summary" ${vars[@]+"${vars[@]}"} \
		"$BASH" "$root/tools/compare-prose.sh" "$@") >"$work/stdout" 2>"$work/stderr" || status=$?
	stdout=$(cat "$work/stdout")
	stderr=$(cat "$work/stderr")
	summary=$(cat "$work/summary" 2>/dev/null) || summary=
}

a='a.md:3: x (prh)'
b='b.md:10: y (prh)'
c='b.md:9-10: z (sentence-length)'
n=$'\n'

# compare <名前> <前の指摘> <後の指摘> <増えた件数> <減った件数> <増えた指摘> [<ファイル数>]
compare() {
	local name=$1 before_status=1 after_status=1 files=${7:-2} want
	count=$((count + 1))
	[ -n "$2" ] || before_status=0
	[ -n "$3" ] || after_status=0
	repo "$count" "$before_status" "$(output "$2" "$files")" "$after_status" "$(output "$3" "$files")"
	run -- main "$count"
	want="== $count${n}$files ファイルを検査し、増えた指摘 $4 件、減った指摘 $5 件${6:+$n$6}"
	if [ "$status" -ne 0 ] || [ "$stdout" != "$want" ]; then
		report "$name" "0: $want" "$status: $stdout$stderr"
	fi
}

compare 'どちらも 0 件' '' '' 0 0 ''
compare '同じ' "$a$n$b$n" "$a$n$b$n" 0 0 ''
compare '増える' "$a$n" "$a$n$b$n" 1 0 "  + $b"
compare '0 件から増える' '' "$b$n$c$n$a$n" 3 0 "  + $b$n  + $c$n  + $a"
compare '減る' "$a$n$b$n" "$b$n" 0 1 ''
compare '0 件に減る' "$a$n$b$n" '' 0 2 ''
compare '増えて減る' "$a$n$b$n" "$b$n$c$n" 1 1 "  + $c"
compare '同じ指摘が 2 件から 3 件' "$a$n$a$n" "$a$n$a$n$a$n" 1 0 "  + $a"
compare '同じ指摘が 3 件から 2 件' "$a$n$a$n$a$n" "$a$n$a$n" 0 1 ''
compare '並び順だけが違う' "$a$n$b$n" "$b$n$a$n" 0 0 ''
compare '行番号だけが違う' "$a$n" "a.md:4: x (prh)$n" 1 1 '  + a.md:4: x (prh)'
compare '改行を表す \n と |' '' 'a.md:3: x 「a\nb | c」 (prh)'"$n" 1 0 '  + a.md:3: x 「a\nb | c」 (prh)'
compare '1 ファイルだけで 0 件' '' '' 0 0 '' 1
compare '1 ファイルだけで増える' '' "$a$n" 1 0 "  + $a" 1
compare '不正な UTF-8' '' $'a.md:3: \xff (prh)\n' 1 0 $'  + a.md:3: \xff (prh)'

# uncheckable <名前> <標準エラー出力に含む文字列> <前の終了コード> <前の出力> <後の終了コード> <後の出力>
# 後に続くリポジトリは検査することも見る
uncheckable() {
	local name=$1 want=$2
	shift 2
	count=$((count + 1))
	repo "$count" "$@"
	run -- main "$count" ok
	if [ "$status" -ne 2 ] || [[ $stderr != *"$want"* ]] ||
		[ "$stdout" != "== $count${n}検査できませんでした$n== ok${n}2 ファイルを検査し、増えた指摘 1 件、減った指摘 0 件$n  + $b" ] ||
		[[ $summary != *"### $count$n${n}検査できませんでした"*"### ok$n${n}2 ファイルを検査し、増えた指摘 1 件"* ]]; then
		report "$name" "2: $want" "$status: $stdout$n$stderr$n$summary"
	fi
}

repo ok 0 "$(output '')" 1 "$(output "$b$n")"
unreadable='検査の出力を読めません'
one=$(output "$a$n")
uncheckable '前の検査が終了コード 2' '1 個のリポジトリを検査できませんでした' 2 '' 1 "$one"
uncheckable '後の検査が、件数まで出してから終了コード 2' '1 個のリポジトリを検査できませんでした' 1 "$one" 2 "$one"
uncheckable '出力がない' "$unreadable" 1 "$one" 0 ''
uncheckable '件数の行がない' "$unreadable" 1 "$one" 1 "$a"
no_files='検査するファイルがありません'
uncheckable '前も後も 0 ファイル' "$no_files" 0 "$(output '' 0)" 0 "$(output '' 0)"
uncheckable '前だけ 0 ファイル' "$no_files" 0 "$(output '' 0)" 0 "$(output '' 1)"
uncheckable '後だけ 0 ファイル' "$no_files" 0 "$(output '' 1)" 0 "$(output '' 0)"
uncheckable '件数が合わない' "$unreadable" 1 "$one" 1 "$b$n$one"

# 件数の行を変える PR で、エラーの案内どおりに pattern を直すと、変更前の出力も読める
reworded="$a${n}prose: 2 ファイルを調べました。指摘は 1 件です"
uncheckable '件数の行の文を変えた' '変更前と変更後の両方の形を読めるように' 1 "$one" 1 "$reworded"
count=$((count + 1))
cp -f "$root/tools/compare-prose.sh" "$work/original.sh"
sed "s/local pattern=.*/local pattern='^prose: \\\\([0-9][0-9]*\\\\) ファイル.*指摘は \\\\([0-9][0-9]*\\\\) 件です\$'/" "$work/original.sh" >"$root/tools/compare-prose.sh"
run -- main "$((count - 1))"
cp -f "$work/original.sh" "$root/tools/compare-prose.sh"
if [ "$status" -ne 0 ] || [[ $stdout != *'2 ファイルを検査し、増えた指摘 0 件、減った指摘 0 件' ]]; then
	report '両方の形を読める pattern に直した' '0: 2 ファイルを検査し、増えた指摘 0 件、減った指摘 0 件' "$status: $stdout$stderr"
fi

echo >"$work/file"
for name in none file; do
	count=$((count + 1))
	run -- main "$name" ok
	if [ "$status" -ne 2 ] || [[ $stdout != "== $name${n}検査できませんでした$n== ok${n}2 ファイルを検査し、増えた指摘 1 件"* ]] ||
		[[ $stderr != *"$name に入れませんでした"* ]] || [[ $stderr == *"$unreadable"* ]]; then
		report "入れないリポジトリ: $name" "2: $name に入れませんでした" "$status: $stdout$n$stderr"
	fi
done

count=$((count + 1))
mkdir "$work/elsewhere"
repo elsewhere/ok 0 "$(output '')" 0 "$(output '')"
run CDPATH="$work/elsewhere" -- main ok
if [ "$status" -ne 0 ] || [[ $stdout != $'== ok\n2 ファイルを検査し、増えた指摘 1 件'* ]]; then
	report 'CDPATH に同じ名前のリポジトリがある' 0 "$status: $stdout$n$stderr"
fi

# 別の clone の main は、変更後と同じ検査を持つ
count=$((count + 1))
git clone -q "$root" "$work/clone"
echo after >"$work/clone/tools/_textlint/side"
git -C "$work/clone" commit -q -a -m after
run GIT_DIR="$work/clone/.git" -- main ok
if [ "$status" -ne 0 ] || [[ $stdout != $'== ok\n2 ファイルを検査し、増えた指摘 1 件'* ]]; then
	report '別の clone を指す GIT_DIR を受け継ぐ' 0 "$status: $stdout$n$stderr"
fi

# usage <名前> <標準エラー出力に含む文字列> [<引数>...]
usage() {
	local name=$1 want=$2
	shift 2
	count=$((count + 1))
	run -- "$@"
	if [ "$status" -ne 2 ] || [[ $stderr != *"$want"* ]]; then
		report "$name" "2: $want" "$status: $stdout$stderr"
	fi
}
usage '引数なし' 'Usage:'
usage 'リポジトリなし' 'Usage:' main
usage '存在しない base' '取り出せませんでした' 0000000000000000000000000000000000000000 ok

# base が先に進んでいても、分かれたところの検査と比べる
count=$((count + 1))
git -C "$root" checkout -q -b ahead
git -C "$root" rm -q --cached tools/_textlint/run.sh
git -C "$root" commit -q -m ahead
git -C "$root" symbolic-ref HEAD refs/heads/main
git -C "$root" reset -q
run -- ahead ok
[ "$status" -eq 0 ] || report 'base が先に進んでいる' 0 "$status: $stdout$stderr"

# 信用できない本文が、GitHub Actions への命令や summary の HTML・Markdown にならない
count=$((count + 1))
evil='::error::x.md:1: </pre><img src=x> & &lt; ``` | **x** ##[error] (prh)'
repo evil 0 "$(output '')" 1 "$(output "$evil$n")"
run GITHUB_ACTIONS=true -- main evil
token=$(sed -n '1s/^::stop-commands::\([0-9a-f]\{32\}\)$/\1/p' "$work/stdout")
if [ "$status" -ne 0 ] || [ -z "$token" ] ||
	[ "$stdout" != "::stop-commands::$token$n== evil${n}2 ファイルを検査し、増えた指摘 1 件、減った指摘 0 件$n  + $evil$n::$token::" ]; then
	report '命令を止める' '::stop-commands:: で囲む' "$status: $stdout$stderr"
fi
# 固定の印だと、検査する文章に書いて命令を再開できる
count=$((count + 1))
run GITHUB_ACTIONS=true -- main evil
again=$(sed -n '1s/^::stop-commands:://p' "$work/stdout")
if [ -z "$again" ] || [ "$again" = "$token" ]; then
	report '命令を再開する印が実行のたびに変わる' "$token 以外" "$again"
fi
count=$((count + 1))
want="### evil$n${n}2 ファイルを検査し、増えた指摘 1 件、減った指摘 0 件$n$n<pre>$n::error::x.md:1: &lt;/pre>&lt;img src=x> &amp; &amp;lt; \`\`\` | **x** ##[error] (prh)$n</pre>"
[[ $summary == *"$want" ]] || report 'summary で HTML の記号を置き換える' "$want" "$summary"
count=$((count + 1))
run GITHUB_ACTIONS=true -- main none
[[ $stdout == "::stop-commands::"*"::" ]] && [ "$status" -eq 2 ] || report '検査できないときも、命令を止めたままにしない' 2 "$status: $stdout"

# 1 行 1000 バイト余りの指摘を 1500 件ずつ、2 つのリポジトリで増やす。& は 5 バイトに伸びる
count=$((count + 1))
many=$(awk 'BEGIN { for (i = 0; i < 500; i++) pad = pad "&x"; for (i = 1; i <= 1500; i++) printf "a.md:%d: %s (prh)\n", i, pad }')
repo many 0 "$(output '')" 1 "$(output "$many$n")"
run -- main many many
size=$(wc -c <"$work/summary")
shown=$(grep -c '^a\.md:' "$work/summary") || :
omitted=$(sed -n 's/^長いので省いた \([0-9]*\) 件は.*/\1/p' "$work/summary" | awk '{ sum += $1 } END { print sum + 0 }')
if [ "$status" -ne 0 ] || [ "$size" -gt 1048576 ] || [ "$size" -lt 900000 ] || [ "$((shown + omitted))" -ne 3000 ] ||
	[ "$(grep -c '^  + ' "$work/stdout")" -ne 3000 ]; then
	report 'summary を 1 MiB に収め、ログには全部を出す' '合わせて 3000 件' "$status: $size バイト、表示 $shown 件、省略 $omitted 件"
fi

if [ "$failed" -ne 0 ]; then
	echo "$failed 件失敗しました" >&2
	exit 1
fi
echo "$count 件のテストが通りました"
