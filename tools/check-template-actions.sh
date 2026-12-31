#!/usr/bin/env bash
# Usage: tools/check-template-actions.sh [<root>]
#
# workflow-templates/ の uses: の版が、.github/workflows/ で使っている同じ action の版と揃っているかを見る
# Dependabot は .github/workflows/ の uses: しか上げず、workflow-templates/ は手で揃えるため (docs/cspell.md)
# YAML は行ごとに読む。uses: を含むのに版を読めない行 ({ uses: ... } や値が次の行にあるものなど) は、run: の中や行末コメントでもエラーにする
# 1 行に uses: と続けて書かないキー (? uses や "\u0075ses") は見つけられない

set -eu -o pipefail
# UTF-8 のロケールでは、不正なバイトを含む行が正規表現に一致せず見落とすため
export LC_ALL=C

root=${1:-$(dirname -- "$0")/..}
CDPATH='' cd -- "$root"

errors=0
error() {
	printf '%s\n' "$1" >&2
	errors=$((errors + 1))
}

uses_re="^[[:space:]]*(-[[:space:]]+)*[\"']?uses[\"']?[[:space:]]*:([[:space:]]+(.*))?\$"
comment_re='^[[:space:]]*#'
loose_re="(^|[^[:alnum:]_-])uses[\"']?[[:space:]]*:"
double_re='^"([^"]*)"[[:space:]]*([[:space:]]#.*)?$'
single_re="^'([^']*)'[[:space:]]*([[:space:]]#.*)?\$"
plain_re="^([^[:space:]\"'#][^[:space:]]*)[[:space:]]*([[:space:]]#.*)?\$"
ref_re='^([^@[:space:]]+)@([^@[:space:]]+)$'

# 引数のファイルの uses: を、ローカル action を除いて ref_at・ref_action・ref_version に入れる
read_refs() {
	local file line number value
	ref_at=() ref_action=() ref_version=()
	for file in "$@"; do
		if [ ! -f "$file" ] || [ ! -r "$file" ]; then
			error "$file: ファイルとして読めません"
			continue
		fi
		number=0
		while IFS= read -r line || [ -n "$line" ]; do
			number=$((number + 1))
			if [[ $line =~ $uses_re ]]; then
				value=${BASH_REMATCH[3]:-}
				if [[ $value =~ $double_re ]] || [[ $value =~ $single_re ]] || [[ $value =~ $plain_re ]]; then
					value=${BASH_REMATCH[1]}
				else
					value=
				fi
				case $value in ./*) continue ;; esac
				if [[ $value =~ $ref_re ]]; then
					ref_at+=("$file:$number")
					ref_action+=("${BASH_REMATCH[1]}")
					ref_version+=("${BASH_REMATCH[2]}")
					continue
				fi
			elif [[ $line =~ $comment_re ]] || ! [[ $line =~ $loose_re ]]; then
				continue
			fi
			error "$file:$number: uses: の版を読めません。uses: <action>@<版> の形で 1 行に書いてください"
		done <"$file"
	done
}

shopt -s nullglob
workflows=(.github/workflows/*.yml .github/workflows/*.yaml)
templates=(workflow-templates/*.yml workflow-templates/*.yaml)
if [ "${#workflows[@]}" -eq 0 ]; then
	error ".github/workflows/ に *.yml・*.yaml が見つかりません"
	exit 1
fi
if [ "${#templates[@]}" -eq 0 ]; then
	error "workflow-templates/ に *.yml・*.yaml が見つかりません"
	exit 1
fi

# action ごとに最初に見つけた版を揃える先にする。版が割れている action は揃える先が決まらないので、テンプレートとは比べない
actions=() versions=() places=() split=()
find_action() {
	for ((found = 0; found < ${#actions[@]}; found++)); do
		[ "${actions[found]}" != "$1" ] || return 0
	done
	return 1
}

read_refs "${workflows[@]}"
for ((i = 0; i < ${#ref_at[@]}; i++)); do
	if ! find_action "${ref_action[i]}"; then
		actions+=("${ref_action[i]}")
		versions+=("${ref_version[i]}")
		places+=("${ref_at[i]}")
		split+=(false)
	elif [ "${ref_version[i]}" != "${versions[found]}" ]; then
		split[found]=true
		error "${ref_at[i]}: ${ref_action[i]} の版 ${ref_version[i]} が ${places[found]} の ${versions[found]} と割れています。.github/workflows/ の中で同じ版に揃えてください"
	fi
done

before=$errors
read_refs "${templates[@]}"
if [ "${#ref_at[@]}" -eq 0 ] && [ "$errors" -eq "$before" ]; then
	error "workflow-templates/ に版を比べる uses: が見つかりません"
fi
for ((i = 0; i < ${#ref_at[@]}; i++)); do
	if ! find_action "${ref_action[i]}"; then
		error "${ref_at[i]}: ${ref_action[i]} は .github/workflows/ で使っていないので、版 ${ref_version[i]} を比べられません"
	elif [ "${split[found]}" = false ] && [ "${ref_version[i]}" != "${versions[found]}" ]; then
		error "${ref_at[i]}: ${ref_action[i]} の版 ${ref_version[i]} が ${places[found]} の ${versions[found]} とずれています。この行を ${ref_action[i]}@${versions[found]} に直してください"
	fi
done

if [ "$errors" -ne 0 ]; then
	exit 1
fi
echo "workflow-templates/ の uses: ${#ref_at[@]} 件は .github/workflows/ と同じ版です"
