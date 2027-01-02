#!/usr/bin/env bash
# Usage: tools/check-consumers.sh [<root>]
#
# repository: tamachi-go/<名前> を checkout するワークフローどうしで、リポジトリの一覧が同じかを見る
# 1 つのワークフローの中でも、checkout した一覧と、step やスクリプトの引数で使う consumers/<名前> の一覧を比べる
# YAML は行ごとに読むので、repository: と値は 1 行に書く

set -eu -o pipefail
export LC_ALL=C

root=${1:-$(dirname -- "$0")/..}
CDPATH='' cd -- "$root"
shopt -s nullglob

awk '
	function add(kind, name) {
		sub(/.*\//, "", name)
		files[FILENAME]
		names[name]
		seen[FILENAME, kind, name]
	}
	/^[[:space:]]*#/ { next }
	match($0, /repository:[[:space:]]*["\047]?tamachi-go\/[A-Za-z0-9._-]+/) { add("checkout", substr($0, RSTART, RLENGTH)) }
	/^[[:space:]-]*path:/ { next }
	{
		for (rest = $0; match(rest, /consumers\/[A-Za-z0-9._-]+/); rest = substr(rest, RSTART + RLENGTH))
			add("consumers/ を使う側", substr(rest, RSTART, RLENGTH))
	}
	END {
		kinds["checkout"]
		kinds["consumers/ を使う側"]
		for (file in files) for (kind in kinds) for (name in names) {
			total++
			if (!((file, kind, name) in seen)) {
				failed = 1
				printf "%s: %s に %s がありません。一覧を持つすべてのワークフローで揃えてください\n", file, kind, name | "sort >&2"
			}
		}
		if (!total) {
			print "tamachi-go のリポジトリを checkout するワークフローが見つかりません" | "sort >&2"
			failed = 1
		}
		close("sort >&2")
		exit failed
	}
' .github/workflows/*.yml .github/workflows/*.yaml </dev/null
echo "リポジトリの一覧は、どのワークフローでも同じです"
