#!/usr/bin/env bash
# Usage: tools/check-mise-lock_test.sh
#
# mise を偽物に置き換え、ネットワークを使わずに check-mise-lock.sh の判定だけを試す

set -eu -o pipefail

script=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/check-mise-lock.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
count=0
failed=0

# 作り直しでは、渡された mise.lock の後ろに FAKE_BODY を足す
mkdir "$work/bin"
cat >"$work/bin/mise" <<'FAKE'
#!/usr/bin/env bash
case "$*" in
'lock --check') exit "$FAKE_CHECK" ;;
'-C '*' lock --check') exit "$FAKE_NEW_CHECK" ;;
'-C '*' lock')
	[ -f "$2/mise.toml" ] || exit 9
	for dir in "$MISE_CACHE_DIR" "$MISE_DATA_DIR" "$MISE_STATE_DIR" "$MISE_CONFIG_DIR"; do
		[ "${dir%/*}" = "${2%/*}" ] && [ ! -e "$dir" ] || exit 9
	done
	printf '%s' "${2%/*}" >"$FAKE_WORK"
	printf '%s' "$FAKE_BODY" >>"$2/mise.lock"
	exit "$FAKE_LOCK"
	;;
*) exit 9 ;;
esac
FAKE
chmod +x "$work/bin/mise"

# check <名前> <終了コード> <出力に含む文字列> <mise.lock> <作り直した中身> [<変数>=<値>]...
check() {
	local name=$1 want_status=$2 want=$3 lock=$4 body=$5 root got left status=0
	shift 5
	count=$((count + 1))
	root=$work/$count
	mkdir -p "$root/repo"
	: >"$root/repo/mise.toml"
	printf '%s' "$lock" >"$root/repo/mise.lock"
	got=$(env PATH="$work/bin:$PATH" FAKE_WORK="$root/work" FAKE_BODY="$body" FAKE_CHECK=0 FAKE_LOCK=0 FAKE_NEW_CHECK=0 "$@" \
		"$BASH" "$script" "$root/repo" 2>&1) || status=$?
	if [ "$status" -ne "$want_status" ] || [[ $got != *"$want"* ]]; then
		failed=$((failed + 1))
		printf 'FAIL: %s\n--- 期待 (終了コード %s)\n%s\n--- 実際 (終了コード %s)\n%s\n' "$name" "$want_status" "$want" "$status" "$got" >&2
	fi
	left=$(cat "$root/work" 2>/dev/null) || left=
	if [ "$(cat "$root/repo/mise.lock" && echo .)" != "$lock." ] || [ -e "$left" ]; then
		failed=$((failed + 1))
		printf 'FAIL: %s: mise.lock を書き換えたか、一時ファイルを残しました\n' "$name" >&2
	fi
}

v4=$'lockfile_version = 4\n'
v5=$'lockfile_version = 5\n'
body=$'checksum = "sha256:aa"\nurl = "https://a/b"\n'
marked=$'checksum = "sha256:aa"\nchecksum_source = "mise-versions"\nurl = "https://a/b"\n'
same='作り直したものと同じです'
differ='作り直したものと違います'
retry='作り直せず'

check '同じ' 0 "$same" "$v5$body" "$body"
check '古い書式のまま同じ' 0 "$same" "$v4$body" "$body"
check 'checksum_source がコミットしたものにだけある' 0 "$same" "$v5$marked" "$body"
check 'checksum_source が作り直したものにだけある' 0 "$same" "$v5$body" "$marked"
check 'チェックサムが違う' 1 '-checksum = "sha256:bb"' "$v5${body/aa/bb}" "$body"
check 'チェックサムと checksum_source が違う' 1 "$differ" "$v5${body/aa/bb}" "$marked"
check 'URL が違う' 1 '+url = "https://a/b"' "$v5${body/a\/b/a/c}" "$body"
check '行が足りない' 1 "$differ" "$v5"$'url = "https://a/b"\n' "$body"
check '行が余る' 1 "$differ" "$v5$body"$'extra = 1\n' "$body"
check '書式の行がない' 1 "$differ" "$body" "$v5$body"
check 'コミットしたものが --check で落ちる' 3 '' "$v5$body" "$body" FAKE_CHECK=3
check '作り直しが失敗する' 1 "$retry" "$v5$body" "$body" FAKE_LOCK=1
check '作り直したものに抜けがある' 1 "$retry" "$v5$body" '' FAKE_NEW_CHECK=1

if [ "$failed" -ne 0 ]; then
	echo "$failed 件失敗しました" >&2
	exit 1
fi
echo "$count 件のテストが通りました"
