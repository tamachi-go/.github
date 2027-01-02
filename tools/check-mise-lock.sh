#!/usr/bin/env bash
# Usage: tools/check-mise-lock.sh [<root>]
#
# mise.lock を配布元の情報から作り直し、コミットしたものと比べる。作り直しは一時ディレクトリでするので、手元の mise.lock は変わらない
# mise lock --check は URL やチェックサムの値の誤りを検出せず、残っている mise.lock に mise lock を実行しても、チェックサムなどの誤った値は直らない

set -eu -o pipefail

root=${1:-$(dirname -- "$0")/..}
CDPATH='' cd -- "$root"

mise lock --check

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/repo"
cp mise.toml "$work/repo/"
# 書式のバージョンだけは引き継ぐ。mise は既存の mise.lock の書式を保つので、空から作ると古い書式の mise.lock と必ず違ってしまう
sed -n '/^lockfile_version = /p' mise.lock >"$work/repo/mise.lock"

# 手元や CI のキャッシュ・入っているツール・各自の設定を使わせない
export MISE_CACHE_DIR=$work/cache MISE_DATA_DIR=$work/data MISE_STATE_DIR=$work/state MISE_CONFIG_DIR=$work/config
export MISE_TRUSTED_CONFIG_PATHS=$work/repo

# mise lock は GitHub API につながらないと、URL やチェックサムが抜けたまま成功することがある
if ! mise -C "$work/repo" lock || ! mise -C "$work/repo" lock --check; then
	echo "mise.lock を作り直せず、比べられませんでした。配布元や GitHub API に一時的につながらないだけなら、実行し直してください" >&2
	exit 1
fi

# checksum_source は、正しい mise.lock でも付かないことがあるので比べない (mise-versions につながらないときや、mise.lock にないツールを mise install で入れたとき)
if ! diff -u -I '^checksum_source = ' mise.lock "$work/repo/mise.lock"; then
	cat >&2 <<'MESSAGE'
mise.lock が、配布元の情報から作り直したものと違います (- がコミットしたもの、+ が作り直したもの)
心当たりのない URL やチェックサムの違いは、改ざんや配布物の差し替えの可能性があるので、先に原因を確かめてください
直すときは rm mise.lock && mise lock を実行し、差分を確かめてコミットしてください (mise.lock を残したままでは直らない値があります)
MESSAGE
	exit 1
fi
echo "mise.lock は、配布元の情報から作り直したものと同じです"
