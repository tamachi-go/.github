#!/usr/bin/env bash
# Usage: tools/relevant-changes.sh <base> <path>... >>"$GITHUB_OUTPUT"
#
# base から HEAD までに <path> のファイルが変わっていれば relevant=true を、変わっていなければ relevant=false を出す
# 変わったファイルの名前を git diff --name-only で並べて調べると、移動したファイルの元の名前が出ず、ASCII 以外の名前は "\343..." の形に変わるので見逃す

set -eu -o pipefail

# 受け継いだ GIT_DIR などがあると、今いるリポジトリではなく別のリポジトリを比べるため外す (linked worktree のフックの中では GIT_DIR が渡される)
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR

if [ "$#" -lt 2 ]; then
	echo "Usage: tools/relevant-changes.sh <base> <path>..." >&2
	exit 2
fi
base=$1
shift

status=0
git diff --quiet "$base" HEAD -- "$@" || status=$?
case $status in
0)
	echo "関係するファイルは変わっていないので、検査せずに終わります: $*" >&2
	echo "relevant=false"
	;;
1) echo "relevant=true" ;;
# 比べられなかったときは、省略せずに落とす
*) exit "$status" ;;
esac
