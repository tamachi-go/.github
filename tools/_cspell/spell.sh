#!/usr/bin/env bash
# Usage: SPELL_CSPELL=<cspell> spell.sh [<file>...]
#
# 今いるディレクトリのリポジトリを cspell でスペルチェックする。引数なしで追跡しているファイル全体、引数でファイル (リポジトリ直下からのパス) を見る
#   - run.sh が SPELL_CSPELL に cspell の実行ファイルのパスを入れて呼ぶ
#   - 設定はそのリポジトリの直下の cspell.config.yaml (辞書もそのリポジトリのもの)
#
# 引数がなければ git ls-files の一覧 (追跡しているファイルだけ) を見る。glob で探すと、追跡していない無視ファイル (mise.local.toml など) を拾い、
#   --gitignore を付けると git add -f で追跡しているファイルを見落とすため
# ファイルを --file=<path> で渡すのは、glob として渡すと #・!・先頭の空白で始まる名前が調べられないため
#   --file でも cspell.config.yaml の ignorePaths と cspell の既定の除外 (lock・画像など) は効き、ドットファイルも --dot なしで調べる
# パスに ./ を付けるのは、stdin や stdin://... という名前を cspell が標準入力と取り違えるため
# 名前に改行がある・末尾が空白のファイルは、cspell の --file が見つけられず黙って skipped にするので、cspell を流す前にすべて挙げて止める
#   末尾の空白は JavaScript の trim が外す文字 (スペース・タブ・CR・VT・FF・U+00A0・U+FEFF・全角スペースなどの Zs・U+2028・U+2029)
#   先頭は ./ を付けるので削られない。--no-must-find-files を外すと見つからないファイルはエラーになるが、
#   ステージしたファイルがすべて除外 (png・lock など) に当たるときも失敗するので使わない
#   名前はバイト列で比べ、エラーでも $'\302\240' のように見える形で出すため、そこだけ LC_ALL=C にする
# xargs が一覧を分けて cspell を何度か流しても、どれかが失敗すれば xargs の終了コードが 0 以外になる
# pipefail は git ls-files の失敗も終了コードに出すため
# cspell:words pipefail esac toplevel

set -eu -o pipefail

# このスクリプトは .github から取ってきたキャッシュに置かれるので、置き場所ではなく今いるディレクトリのリポジトリの直下を基準にする (引数のパスも直下から)
# GIT_DIR などを外すのは、受け継いだ値が別の場所を指すことがあるため
#   linked worktree のフックの中では GIT_DIR が渡され、そのままだと今いるディレクトリを直下と答える
#   親リポジトリのフックからサブモジュールで流すと、git ls-files が親の一覧を返す
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
root=$(git rev-parse --show-toplevel)
cd "$root"

cspell=${SPELL_CSPELL:?spell: SPELL_CSPELL がありません。run.sh から呼んでください}

untrimmed() {
	local LC_ALL=C
	case $1 in
	*$'\n'* | *[$' \t\v\f\r'] | *$'\xc2\xa0' | *$'\xef\xbb\xbf' | *$'\xe1\x9a\x80' | *$'\xe2\x81\x9f' | *$'\xe3\x80\x80' | \
		*$'\xe2\x80'[$'\x80\x81\x82\x83\x84\x85\x86\x87\x88\x89\x8a\xa8\xa9\xaf'])
		return 1
		;;
	esac
}

check_and_run() {
	local f files=() bad=()
	while IFS= read -r -d '' f; do
		if ! untrimmed "$f"; then
			bad+=("$f")
			continue
		fi
		case $f in
		/* | ./*) files+=("--file=$f") ;;
		*) files+=("--file=./$f") ;;
		esac
	done
	if [ "${#bad[@]}" -ne 0 ]; then
		echo "spell: 次のファイルは名前に改行があるか末尾が空白なので、cspell で調べられません。名前を変えてください:" >&2
		(
			LC_ALL=C
			printf '  %q\n' "${bad[@]}" >&2
		)
		return 1
	fi
	[ "${#files[@]}" -ne 0 ] || return 0
	printf '%s\0' "${files[@]}" | xargs -0 "$cspell" --config ./cspell.config.yaml --no-progress --no-must-find-files
}

if [ "$#" -eq 0 ]; then
	git ls-files -z
else
	printf '%s\0' "$@"
fi | check_and_run
