#!/usr/bin/env bash
# Usage: tools/check-copied-scripts.sh [--warn] <リポジトリのパス>...
#
# 各リポジトリに写した tools/spell.sh・tools/prose.sh が、このリポジトリの作業ツリーのものと同じかを見る。見るのは各リポジトリの HEAD のコミット
# どちらも bash で呼ぶので、実行権限の違いはずれとみなさない
# 終了コードは、違うものか、ないものがあれば 1、調べられないリポジトリがあれば 2。--warn を付けると、1 の代わりに 0 で終わる
# tools/prose.sh は、まだ入れていないリポジトリがあるので、なくても 1 にしない

set -eu -o pipefail

# 受け継いだ GIT_DIR などがあると、渡したリポジトリではなく別のリポジトリを見るため外す (linked worktree のフックの中では GIT_DIR が渡される)
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR

warn=
if [ "${1:-}" = --warn ]; then
	warn=true
	shift
fi
if [ "$#" -eq 0 ]; then
	echo "Usage: tools/check-copied-scripts.sh [--warn] <リポジトリのパス>..." >&2
	exit 2
fi
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
summary=${GITHUB_STEP_SUMMARY:-/dev/null}

say() {
	echo "$1"
	echo "- $1" >>"$summary"
}

printf '## 各リポジトリに写した tools/spell.sh・tools/prose.sh\n\n' >>"$summary"
drifted=0
failed=0
for repo in "$@"; do
	name=$(basename -- "$repo")
	for script in tools/spell.sh tools/prose.sh; do
		blob=$(git hash-object --no-filters -- "$root/$script")
		if ! entry=$(git -C "$repo" ls-tree HEAD -- "$script"); then
			failed=$((failed + 1))
			say "$name: $script を調べられませんでした"
			continue
		fi
		case $script:$entry in
		*" blob $blob"$'\t'*) say "$name: $script は同じです" ;;
		tools/prose.sh:) say "$name: $script はまだないので飛ばします" ;;
		*:)
			drifted=$((drifted + 1))
			say "$name: $script がありません"
			;;
		*)
			drifted=$((drifted + 1))
			say "$name: $script が違います"
			;;
		esac
	done
done

if [ "$drifted" -gt 0 ]; then
	message="各リポジトリのスクリプトのうち $drifted 個が、このリポジトリのものと違うか、ありません。このリポジトリのものを、変えずに写してください"
	if [ -n "$warn" ]; then
		echo "::warning::$message"
	else
		echo "$message" >&2
	fi
fi
[ "$failed" -eq 0 ] || exit 2
[ "$drifted" -eq 0 ] || [ -n "$warn" ] || exit 1
