#!/usr/bin/env bash
# Usage: run.sh [<file>...]
#
# 今いるディレクトリのリポジトリを、このディレクトリの package-lock.json で固定した cspell で調べる (調べ方は spell.sh)
#   - 各リポジトリでは、tools/spell.sh が SPELL_SHA の版を .github から取ってきて、そのキャッシュの run.sh を呼ぶ
#   - .github 自身の mise run spell は、作業ツリーのものを直接呼ぶ
#
# cspell は SPELL_CACHE_DIR (既定は ${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/cspell) の deps/ に、
#   package.json と package-lock.json の中身で決まる名前で入れ、どのリポジトリ・worktree からも共有する
# npm ci は deps/.tmp/ の一時ディレクトリで済ませてから、deps/<名前>.<一時の名前> に移し、deps/<名前> の symlink を張って公開する
#   同時に走っても (lefthook の parallel、複数のリポジトリ・worktree)、作りかけの node_modules を読んだり、上書きし合ったりしないため
#   symlink を挟むのは、mv は行き先のディレクトリが既にあるとその中に入れてしまい、ln -sn は既にあれば失敗するため
# 使わなくなったものは clean.sh が消す。掃除が失敗しても spell の結果には響かせない

set -eu -o pipefail

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
cache=${SPELL_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/tamachi-go/cspell}
mkdir -p "$cache/deps/.tmp"
SPELL_CACHE_DIR=$(CDPATH='' cd -- "$cache" && pwd)
export SPELL_CACHE_DIR
deps_dir=$SPELL_CACHE_DIR/deps
key=$(cat "$here/package.json" "$here/package-lock.json" | git hash-object --stdin)
deps=$deps_dir/$key
cspell=$deps/node_modules/.bin/cspell

if [ ! -x "$cspell" ]; then
	tmp=$(mktemp -d "$deps_dir/.tmp/XXXXXX")
	trap 'rm -rf "$tmp"' EXIT
	cp "$here/package.json" "$here/package-lock.json" "$tmp/"
	(cd "$tmp" && npm ci --ignore-scripts --no-audit --no-fund)
	store=$key.${tmp##*/}
	mv "$tmp" "$deps_dir/$store"
	tmp=$deps_dir/$store
	# 失敗したら、同時に走った別の実行が先に公開している。最後に exec するので trap に頼らず、ここで自分のものを消す
	ln -sn "$store" "$deps" 2>/dev/null || rm -rf "$tmp"
	trap - EXIT
	if [ ! -x "$cspell" ]; then
		echo "spell: $cspell がありません。symlink の $deps を消して流し直してください" >&2
		exit 1
	fi
fi
# 同時に走った clean.sh が消した直後でも、ここで止めない (cspell がなければ spell.sh が失敗する)
touch -h "$deps" 2>/dev/null || :

bash "$here/clean.sh" >/dev/null 2>&1 || :

SPELL_CSPELL=$cspell exec bash "$here/spell.sh" "$@"
