#!/usr/bin/env bash
# Usage: SPELL_CACHE_DIR=<dir> clean.sh
#
# tools/_textlint/run.sh も、自分のキャッシュの掃除に使う
# run.sh が毎回流し、SPELL_CACHE_DIR の使わなくなったものを消す。.github の main が変わるたびに <sha>/ が、cspell の版が上がるたびに deps/ が増えていくため
#   - tools/spell.sh が取ってきた <sha>/ (名前が 40 桁の sha のディレクトリ) で、30 日以上使っていないもの (使うたびに tools/spell.sh が時刻を進めている)
#       tmp/ に mv してから消す。消している途中の <sha>/ を tools/spell.sh が公開済みとみて読まないため
#       ディレクトリを指す symlink は、指す先の時刻で古いかを決め (tools/spell.sh の touch は指す先の時刻を進める)、symlink だけを消して指す先は消さない
#   - 名前が 40 桁の sha の通常のファイル (消された直後に -c なしの touch で作られた空のファイルなど) と、壊れた symlink
#   - deps/ の symlink で 30 日以上使っていないもの (使うたびに run.sh が symlink の時刻を進めている)
#   - deps/ のどの symlink にも指されていない実体 (上で消した symlink の先、mv と ln の間で止まったもの) と、tmp/・deps/.tmp/ の中身で、1 日以上前のもの
#       作っている途中のものを消さないよう 1 日待つ
# find -mtime +N は経った日数を切り捨てて N より大きいものなので、30 日以上は +29、1 日以上は +0 と書く
# 同時に走った別の実行が先に消したものに当たっても続けるよう、set -e にしない (run.sh も結果を見ない)
# cspell:words maxdepth mindepth

set -u

cache=${SPELL_CACHE_DIR:?}

old() {
	[ -n "$(find "$1" -maxdepth 0 -mtime "$2" 2>/dev/null)" ]
}

for d in "$cache"/*; do
	n=${d##*/}
	if [ "${#n}" -ne 40 ]; then
		continue
	fi
	case $n in
	*[!0123456789abcdef]*) continue ;;
	esac
	if { [ -f "$d" ] && [ ! -L "$d" ]; } || { [ -L "$d" ] && [ ! -e "$d" ]; }; then
		rm -f "$d"
		continue
	fi
	if [ ! -d "$d" ] || ! old "$d/" +29; then
		continue
	fi
	mkdir -p "$cache/tmp" && t=$(mktemp -d "$cache/tmp/XXXXXX") && mv "$d" "$t/" && rm -rf "$t"
done
find "$cache/tmp" -mindepth 1 -maxdepth 1 -mtime +0 -exec rm -rf {} + 2>/dev/null

deps=$cache/deps
if [ -d "$deps" ]; then
	find "$deps" -mindepth 1 -maxdepth 1 -type l -mtime +29 -exec rm -f {} +
	find "$deps/.tmp" -mindepth 1 -maxdepth 1 -mtime +0 -exec rm -rf {} + 2>/dev/null
	for f in "$deps"/*.*; do
		if [ -L "$f" ] || [ ! -d "$f" ]; then
			continue
		fi
		used=
		for l in "$deps"/*; do
			if [ -L "$l" ] && [ "$(readlink "$l")" = "${f##*/}" ]; then
				used=1
				break
			fi
		done
		if [ -z "$used" ] && old "$f" +0; then
			rm -rf "$f"
		fi
	done
fi
