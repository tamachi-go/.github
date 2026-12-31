#!/usr/bin/env bash
# Usage: tools/check-template-actions_test.sh

set -eu -o pipefail

script=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/check-template-actions.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
count=0
failed=0

# check <名前> <終了コード> <出力> [<パス> <中身>]...
# パスの末尾が / ならディレクトリを作る。bash は流しているものと同じ版を使う (macOS の 3.2 でも試せるように)
check() {
	local name=$1 want_status=$2 want=$3 root got status=0
	shift 3
	count=$((count + 1))
	root=$work/$count
	mkdir -p "$root/.github/workflows" "$root/workflow-templates"
	while [ "$#" -gt 0 ]; do
		case $1 in
		*/) mkdir -p "$root/$1" ;;
		*) printf '%s' "$2" >"$root/$1" ;;
		esac
		shift 2
	done
	got=$("$BASH" "$script" "$root" 2>&1) || status=$?
	if [ "$status" -ne "$want_status" ] || [ "$got" != "$want" ]; then
		failed=$((failed + 1))
		printf 'FAIL: %s\n--- 期待 (終了コード %s)\n%s\n--- 実際 (終了コード %s)\n%s\n' "$name" "$want_status" "$want" "$status" "$got" >&2
	fi
}

w=.github/workflows/w.yml
t=workflow-templates/t.yml
base=$'steps:\n  - uses: o/a@v1.2.0\n  - uses: o/b@v2.0.0\n'
unreadable='uses: の版を読めません。uses: <action>@<版> の形で 1 行に書いてください'
ok() { echo "workflow-templates/ の uses: $1 件は .github/workflows/ と同じ版です"; }
drift_a="o/a の版 v1.1.0 が $w:2 の v1.2.0 とずれています。この行を o/a@v1.2.0 に直してください"

# 揃っている
check '同じ版' 0 "$(ok 2)" $w "$base" $t "$base"
check 'テンプレートで使わない action が .github/workflows/ にある' 0 "$(ok 1)" $w "$base" $t '- uses: o/a@v1.2.0'
check '.github/workflows/ の複数のファイルで同じ版' 0 "$(ok 1)" $w "$base" .github/workflows/x.yaml "$base" $t '- uses: o/a@v1.2.0'
check 'ローカル action は見ない' 0 "$(ok 1)" $w "$base"$'- uses: ./x\n' $t $'- uses: ./y\n- uses: "./z"\n- uses: o/a@v1.2.0\n'
check 'コメントアウトした行は見ない' 0 "$(ok 1)" $w "$base"$'# - uses: o/a@v9\n' $t $'# - uses: o/a@v9\n  #uses: o/a\n  # - { uses: o/a@v9 }\n- uses: o/a@v1.2.0\n'
check 'with: version は見ない' 0 "$(ok 1)" $w "$base"$'    with:\n      version: 2\n' $t $'- uses: o/a@v1.2.0\n  with:\n    version: 1\n'
check 'uses を含む別のキーは見ない' 0 "$(ok 1)" $w "$base" $t $'- uses: o/a@v1.2.0\n  reuses: o/a@v9\n  my-uses: o/a@v9\n  my_uses: o/a@v9\n  uses-my: o/a@v9\n'

# ずれは書き方によらず見つける
while IFS= read -r line; do
	check "ずれ: $line" 1 "$t:2: $drift_a" $w "$base" $t $'steps:\n'"$line"$'\n'
done <<'LINES'
  - uses: o/a@v1.1.0
    uses: o/a@v1.1.0
uses:   o/a@v1.1.0  
  -   uses : o/a@v1.1.0
  - "uses": o/a@v1.1.0
  - uses: "o/a@v1.1.0"
  - uses: 'o/a@v1.1.0'
  - uses: o/a@v1.1.0 # v1.2.0
  - uses: "o/a@v1.1.0" # v1.2.0
  - uses: 'o/a@v1.1.0' # v1.2.0
LINES
check 'ずれ: CRLF' 1 "$t:1: $drift_a" $w "$base" $t $'- uses: o/a@v1.1.0\r\n'
check 'ずれ: 最後の行に改行がない' 1 "$t:1: $drift_a" $w "$base" $t '- uses: o/a@v1.1.0'
check 'ずれ: 不正な UTF-8 を含む行' 1 "$t:1: $drift_a" $w "$base" $t $'- uses: o/a@v1.1.0 # \xff\n'
check 'ずれ: .yaml のテンプレート' 1 "workflow-templates/t.yaml:1: $drift_a" $w "$base" $t '- uses: o/a@v1.2.0' workflow-templates/t.yaml '- uses: o/a@v1.1.0'
check 'ずれ: .yaml のワークフロー' 1 "$t:1: o/a の版 v1.1.0 が .github/workflows/w.yaml:2 の v1.2.0 とずれています。この行を o/a@v1.2.0 に直してください" .github/workflows/w.yaml "$base" $t '- uses: o/a@v1.1.0'
check 'ずれ: テンプレートの方が新しい' 1 "$t:1: o/a の版 v1.2.1 が $w:2 の v1.2.0 とずれています。この行を o/a@v1.2.0 に直してください" $w "$base" $t '- uses: o/a@v1.2.1'
check 'ずれを全部出す' 1 "$t:1: $drift_a
$t:3: o/b の版 v1.0.0 が $w:3 の v2.0.0 とずれています。この行を o/b@v2.0.0 に直してください
workflow-templates/u.yml:1: $drift_a" \
	$w "$base" $t $'- uses: o/a@v1.1.0\n- uses: o/a@v1.2.0\n- uses: o/b@v1.0.0\n' workflow-templates/u.yml '- uses: o/a@v1.1.0'

# 比べられないものを黙って通さない
check 'ワークフローのファイルがない' 1 '.github/workflows/ に *.yml・*.yaml が見つかりません' $t "$base"
check 'テンプレートのファイルがない' 1 'workflow-templates/ に *.yml・*.yaml が見つかりません' $w "$base" workflow-templates/t.json '{}'
check 'テンプレートに uses: がない' 1 'workflow-templates/ に版を比べる uses: が見つかりません' $w "$base" $t $'steps:\n  - run: true\n'
check 'テンプレートの uses: がローカル action だけ' 1 'workflow-templates/ に版を比べる uses: が見つかりません' $w "$base" $t '- uses: ./x'
check 'ファイルとして読めない' 1 "$t: ファイルとして読めません" $w "$base" $t/ ''
check '.github/workflows/ にない action' 1 "$t:1: o/c は .github/workflows/ で使っていないので、版 v1.0.0 を比べられません" $w "$base" $t '- uses: o/c@v1.0.0'
check '.github/workflows/ の中で版が割れている' 1 ".github/workflows/x.yml:1: o/a の版 v1.1.0 が $w:2 の v1.2.0 と割れています。.github/workflows/ の中で同じ版に揃えてください" \
	$w "$base" .github/workflows/x.yml '- uses: o/a@v1.1.0' $t '- uses: o/a@v1.1.0'
check 'テンプレートで使わない action の版が割れている' 1 "$w:4: o/b の版 v2.0.1 が $w:3 の v2.0.0 と割れています。.github/workflows/ の中で同じ版に揃えてください" \
	$w "$base"'- uses: o/b@v2.0.1' $t '- uses: o/a@v1.2.0'
check 'ワークフローの uses: に版がない' 1 "$w:4: $unreadable" $w "$base"'- uses: o/c' $t '- uses: o/a@v1.2.0'
while IFS= read -r line; do
	check "版を読めない: $line" 1 "$t:2: $unreadable" $w "$base" $t $'- uses: o/a@v1.2.0\n'"$line"$'\n'
done <<'LINES'
- uses: o/a
- uses: "o/a"
- uses: o/a@
- uses: o/a # @v1.2.0
- uses:
- uses: >-
- uses: "o/a@v1.2.0
- uses: o/a@v1.2.0 x
- { uses: o/a@v1.2.0 }
- { name: x, "uses": o/a@v1.2.0 }
- { name: "Build #1", uses: o/a@v1.1.0 }
steps: [uses: o/a@v1.1.0]
- &x uses: o/a@v1.1.0
LINES
check '版を読めない: BOM' 1 "$t:1: $unreadable" $w "$base" $t $'\xef\xbb\xbf- uses: o/a@v1.1.0\n- uses: o/a@v1.2.0\n'

if [ "$failed" -ne 0 ]; then
	echo "$count 件のうち $failed 件が失敗しました" >&2
	exit 1
fi
echo "$count 件すべて通りました"
