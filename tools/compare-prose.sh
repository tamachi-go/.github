#!/usr/bin/env bash
# Usage: tools/compare-prose.sh <base> <リポジトリのパス>...
#
# 各リポジトリの Markdown 全体を、base との merge-base の tools/_textlint と、作業ツリーの tools/_textlint で検査し、増えた指摘と減った件数を出す
# 増えても終了コードは 0。検査できないリポジトリが 1 つでもあれば 2。パスの間違いに気づけるよう、検査するファイルがないリポジトリも検査できないとみなす
# 同じ文章に 2 つの検査を当てるので行番号はずれず、指摘の行をそのまま比べられる。同じ行が重なるときは、その数を比べる

set -eu -o pipefail
# UTF-8 のロケールでは、不正なバイトを含む行で sed や awk が失敗することがある。awk の length をバイト数にするためでもある
export LC_ALL=C
# 受け継いだ GIT_DIR などがあると、比べる元を別のリポジトリから取り出すため外す (linked worktree のフックの中では GIT_DIR が渡される)
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR

if [ "$#" -lt 2 ]; then
	echo "Usage: tools/compare-prose.sh <base> <リポジトリのパス>..." >&2
	exit 2
fi
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
base=$1
shift

work=$(mktemp -d)
resume=
trap 'rm -rf "$work"; [ -z "$resume" ] || echo "::$resume::"' EXIT

# 検査するリポジトリのファイル名や本文が、GitHub Actions への命令 (::error:: など) として働かないようにする
if [ "${GITHUB_ACTIONS:-}" = true ]; then
	resume=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
	echo "::stop-commands::$resume"
fi

# node が mise の shim だと、検査するリポジトリの mise の設定を読むので、実体を先に見つけさせる
node=$(cd "$root" && node -p process.execPath)
PATH=$(dirname -- "$node"):$PATH

mkdir "$work/base"
if ! base=$(git -C "$root" merge-base "$base" HEAD) ||
	! git -C "$root" archive "$base" tools/_textlint tools/_cspell/clean.sh | tar -x -C "$work/base"; then
	echo "比べる元の tools/_textlint を取り出せませんでした" >&2
	exit 2
fi

lines() { awk 'END { print NR }' "$1"; }

# findings <tools/_textlint のあるディレクトリ> <リポジトリ> <指摘を書くファイル>: 検査したファイル数を files に入れる
findings() {
	local status=0 count
	local pattern='^prose: \([0-9][0-9]*\) ファイルを検査し、指摘は \([0-9][0-9]*\) 件です$'
	(
		if ! CDPATH='' cd -- "$2"; then
			echo "$2 に入れませんでした" >&2
			exit 2
		fi
		"$BASH" "$1/tools/_textlint/run.sh" --all
	) >"$work/output" || status=$?
	[ "$status" -le 1 ] || return 1
	files=$(sed -n "s/$pattern/\1/p" "$work/output")
	count=$(sed -n "s/$pattern/\2/p" "$work/output")
	sed "/$pattern/,\$d" "$work/output" >"$3"
	if [ "$count" != "$(lines "$3")" ]; then
		echo "検査の出力を読めません。tools/_textlint/prose.ts の件数の行を変えたなら、tools/compare-prose.sh の pattern を、変更前と変更後の両方の形を読めるように直してください" >&2
		return 1
	fi
	if [ "$files" = 0 ]; then
		echo "$2 に検査するファイルがありません。パスを確かめてください" >&2
		return 1
	fi
}

summary=${GITHUB_STEP_SUMMARY:-/dev/null}
# GitHub の上限は 1 step で 1 MiB。見出しなどの分を残し、リポジトリで等分する
budget=$((1000000 / $#))

cat >>"$summary" <<'MARKDOWN'
## 辞書・ルールの変更で、各リポジトリの Markdown 全体に増える指摘

各リポジトリの検査は変更した行だけを見るので、増えても CI は落ちません。誤検知がないかを確認してください。
MARKDOWN

failed=0
for repo in "$@"; do
	name=$(basename -- "$repo")
	printf '\n### %s\n\n' "$name" >>"$summary"
	echo "== $name"
	if ! findings "$work/base" "$repo" "$work/before" || ! findings "$root" "$repo" "$work/after"; then
		failed=$((failed + 1))
		echo "検査できませんでした"
		echo "検査できませんでした。ジョブのログを見てください。" >>"$summary"
		continue
	fi
	# 前にある行を、同じ数だけ除く
	awk 'FILENAME == ARGV[1] { rest[$0]++; next } rest[$0]-- > 0 { next } { print }' "$work/before" "$work/after" >"$work/added"
	added=$(lines "$work/added")
	removed=$(($(lines "$work/before") + added - $(lines "$work/after")))
	result="$files ファイルを検査し、増えた指摘 $added 件、減った指摘 $removed 件"
	echo "$result"
	sed 's/^/  + /' "$work/added"
	echo "$result" >>"$summary"
	[ "$added" -gt 0 ] || continue
	# <pre> の中は Markdown として読まれないので、HTML の記号だけを置き換える
	awk -v budget="$budget" '
		BEGIN { print "\n<pre>" }
		{ gsub(/&/, "\\&amp;"); gsub(/</, "\\&lt;"); size += length($0) + 1 }
		size > budget { omitted++; next }
		{ print }
		END {
			print "</pre>"
			if (omitted) printf "\n長いので省いた %d 件は、ジョブのログにあります。\n", omitted
		}
	' "$work/added" >>"$summary"
done

if [ "$failed" -ne 0 ]; then
	echo "$failed 個のリポジトリを検査できませんでした" >&2
	exit 2
fi
