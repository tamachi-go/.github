#!/usr/bin/env bash
# Usage: run.sh [--staged | --all]
#
# 今いるディレクトリのリポジトリの Markdown を、このディレクトリの package-lock.json で固定した textlint で検査する (検査の中身は prose.ts)
# textlint は PROSE_CACHE_DIR (既定は ${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/textlint) の deps/ に入れ、リポジトリ・worktree の間で共有する
#   cspell のキャッシュと分けるのは、各リポジトリで動く古い版の clean.sh に消させないため
# 置き方と、同時に実行しても壊れない理由は ../_cspell/run.sh と同じ。掃除にも ../_cspell/clean.sh を使う
#   このディレクトリだけを取り出すと掃除されないので、ほかのリポジトリから使うときは tools/_cspell も一緒に取り出す

set -eu -o pipefail

# 終了コード 1 は指摘があるときだけにし、準備の失敗はすべて 2 にする
tmp=
trap 'rm -rf "$tmp" || :; exit 2' EXIT

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
cache=${PROSE_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/textlint}
if ! mkdir -p "$cache/deps/.tmp"; then
	echo "prose: $cache にキャッシュを作れません" >&2
	exit 1
fi
cache=$(CDPATH='' cd -- "$cache" && pwd)
deps_dir=$cache/deps
key=$(cat "$here/package.json" "$here/package-lock.json" | git hash-object --stdin)
deps=$deps_dir/$key

if [ ! -d "$deps/node_modules/textlint" ]; then
	tmp=$(mktemp -d "$deps_dir/.tmp/XXXXXX")
	cp "$here/package.json" "$here/package-lock.json" "$tmp/"
	# 標準出力は検査の結果だけにする
	# lint・整形・型検査の道具 (devDependencies) は検査に使わないので入れない
	(cd "$tmp" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund) >&2
	store=$key.${tmp##*/}
	mv "$tmp" "$deps_dir/$store"
	tmp=$deps_dir/$store
	# 失敗したら、同時に実行した別のプロセスが先に公開しているので、自分のものを消す
	ln -sn "$store" "$deps" 2>/dev/null || rm -rf "$tmp"
	tmp=
	if [ ! -d "$deps/node_modules/textlint" ]; then
		echo "prose: textlint がありません。symlink の $deps を消して実行し直してください" >&2
		exit 1
	fi
fi
touch -h "$deps" 2>/dev/null || :

SPELL_CACHE_DIR=$cache bash "$here/../_cspell/clean.sh" >/dev/null 2>&1 || :

status=0
node "$here/prose.ts" "$deps" "$@" || status=$?
trap - EXIT
case $status in
0) exit 0 ;;
100) exit 1 ;;
*) exit 2 ;;
esac
