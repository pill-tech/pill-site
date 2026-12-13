#!/usr/bin/env bash
# Tests for scripts/verify-oss-hygiene.sh. Builds throwaway git repos in a temp
# dir. The built-in patterns are decoded from the script at run time and never
# printed, so this file holds none of them either.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERIFY="$ROOT/scripts/verify-oss-hygiene.sh"

WORK="$(mktemp -d)"
cleanup() {
	rm -rf "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_NOSYSTEM=1
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export GIT_AUTHOR_NAME="Test" GIT_AUTHOR_EMAIL="test@example.com"
export GIT_COMMITTER_NAME="Test" GIT_COMMITTER_EMAIL="test@example.com"

OUT="$WORK/out"
ERR="$WORK/err"
PASS=0
FAILED=0
LABEL=""
pass() {
	PASS=$((PASS + 1))
	printf 'ok   %s\n' "$1"
}
# redact: masks every built-in and planted pattern (case-insensitive) with *s,
# so a failing check can show the verifier's output without leaking the very
# text it was meant to hide into a public CI log.
REDACT="$WORK/redact"
: >"$REDACT"
redact() {
	LC_ALL=C awk -v pf="$REDACT" '
		BEGIN { while ((getline p < pf) > 0) if (p != "") pats[++n] = tolower(p) }
		{
			line = $0; low = tolower(line); size = length(line)
			split("", hit)
			for (i = 1; i <= n; i++) {
				p = pats[i]; len = length(p); from = 1
				while (from <= size && (k = index(substr(low, from), p)) > 0) {
					at = from + k - 1
					for (j = 0; j < len; j++) hit[at + j] = 1
					from = at + 1
				}
			}
			masked = ""
			for (c = 1; c <= size; c++) masked = masked ((c in hit) ? "*" : substr(line, c, 1))
			print masked
		}'
}
fail() {
	FAILED=$((FAILED + 1))
	printf 'FAIL %s\n' "$1" | redact >&2
	for f in "$OUT" "$ERR"; do
		[[ -s "$f" ]] && redact <"$f" | sed "s/^/     | $(basename "$f"): /" >&2
	done
	return 0
}

# The built-in patterns, decoded (kept in variables, never echoed).
builtin_b64() {
	sed -n '/^BUILTIN_PATTERNS_B64=(/,/^)/p' "$VERIFY" | sed '1d;$d' | tr -d '\t '
}
BUILTINS=()
while IFS= read -r b; do
	[[ -n "$b" ]] && BUILTINS+=("$(printf '%s' "$b" | base64 --decode)")
done < <(builtin_b64)
if [[ ${#BUILTINS[@]} -lt 8 ]]; then
	printf 'FAIL could not read the built-in patterns from %s\n' "$VERIFY" >&2
	exit 1
fi
SECRET="${BUILTINS[2]}" # any one will do
UPPER="$(printf '%s' "${BUILTINS[0]}" | tr '[:lower:]' '[:upper:]')"
STARS="$(printf '%s' "$UPPER" | sed 's/./*/g')" # UPPER, masked as the report shows it
EXTRA="planted-token-$$"
printf '%s\n' "${BUILTINS[@]}" "$EXTRA" >"$REDACT"

# check LABEL WANT_STATUS DIR [ARGS...]
check() {
	local want=$2 dir=$3 status=0
	LABEL=$1
	shift 3
	(cd "$dir" && "$VERIFY" "$@") >"$OUT" 2>"$ERR" || status=$?
	if [[ "$status" -eq "$want" ]]; then
		pass "$LABEL (exit $status)"
	else
		fail "$LABEL: want exit $want, got $status"
	fi
	# Whatever happens, the matched text itself is never printed.
	for p in "${BUILTINS[@]}" "$EXTRA"; do
		if grep -qiF -- "$p" "$OUT" "$ERR"; then
			fail "$LABEL: output contains a matched pattern"
			break
		fi
	done
}
out_has() {
	grep -qF -- "$1" "$OUT" || fail "$LABEL: stdout lacks '$1'"
}
err_has() {
	grep -qF -- "$1" "$ERR" || fail "$LABEL: stderr lacks '$1'"
}
err_lacks() {
	if grep -qF -- "$1" "$ERR"; then fail "$LABEL: stderr has '$1'"; fi
}

new_repo() {
	git init -q -b main "$1"
	printf 'hello\n' >"$1/README.md"
	git -C "$1" add -A
	git -C "$1" commit -q -m "init"
}

echo "== 1. the script does not match itself"
LABEL="verify-oss-hygiene.sh holds no built-in pattern in plain text"
hit=0
for p in "${BUILTINS[@]}"; do
	if grep -qiF -- "$p" "$VERIFY" "$0"; then hit=1; fi
done
if [[ $hit -eq 0 ]]; then pass "$LABEL"; else fail "$LABEL"; fi

LABEL="failure output is redacted"
printf 'a %s b %s c\n' "$UPPER" "$EXTRA" >"$WORK/leaky"
if redact <"$WORK/leaky" | grep -qiF -e "${BUILTINS[0]}" -e "$EXTRA"; then
	fail "$LABEL"
elif ! redact <"$WORK/leaky" | grep -qF "a ${STARS} b "; then
	fail "$LABEL: unexpected redaction"
else
	pass "$LABEL"
fi

echo "== 2. clean repo"
CLEAN="$WORK/clean"
new_repo "$CLEAN"
check "clean tracked files" 0 "$CLEAN"
out_has "ok: no internal names, paths or IDs in tracked files (8 pattern(s) checked)"
check "clean history" 0 "$CLEAN" --all-history
out_has "tracked files and 1 commit(s) of history"
mkdir "$CLEAN/sub"
check "runs from a subfolder" 0 "$CLEAN/sub"

echo "== 3. tracked contents"
R="$WORK/tracked"
new_repo "$R"
printf 'account = %s\n' "$SECRET" >"$R/config.txt"
git -C "$R" add config.txt
git -C "$R" commit -q -m "add config"
check "built-in pattern in a tracked file" 1 "$R"
err_has "tracked file contents"
err_has "config.txt:1"
printf 'path: /%s/x\n' "$UPPER" >"$R/upper.txt"
git -C "$R" add upper.txt
check "case-insensitive match" 1 "$R"
err_has "upper.txt:1"
printf '\x00\x01%s\x00' "$SECRET" >"$R/blob.bin"
git -C "$R" add blob.bin
check "binary files are checked" 1 "$R"
err_has "blob.bin:1"

echo "== 4. untracked and staged"
U="$WORK/untracked"
new_repo "$U"
printf '%s\n' "$SECRET" >"$U/local.txt"
check "untracked file is ignored" 0 "$U"
git -C "$U" add local.txt
check "staged file is caught" 1 "$U"
printf 'clean\n' >"$U/local.txt"
check "staged content reverted only in the working tree is still caught" 1 "$U"
err_has "staged file contents"
err_has "local.txt:1"
err_lacks "tracked file contents"

echo "== 5. paths"
P="$WORK/paths"
new_repo "$P"
mkdir -p "$P/x-${UPPER}-y"
printf 'fine\n' >"$P/x-${UPPER}-y/file.txt"
git -C "$P" add -A
git -C "$P" commit -q -m "path"
check "pattern in a tracked path" 1 "$P"
err_has "tracked file paths"
err_has "x-${STARS}-y/file.txt"

# Overlapping patterns are masked as their full union, never leaving a tail.
LONG="${BUILTINS[1]}" # the first built-in is a prefix of it
LONG_STARS="$(printf '%s' "$LONG" | sed 's/./*/g')"
if [[ "$LONG" != "${BUILTINS[0]}"* ]]; then
	fail "test setup: built-in 1 no longer starts with built-in 0"
fi
O="$WORK/overlap"
new_repo "$O"
printf 'fine\n' >"$O/x-${LONG}-y.txt"
printf 'fine\n' >"$O/p-alpha-beta-gamma-q.txt"
git -C "$O" add -A
git -C "$O" commit -q -m "overlap"
check "a built-in that is a prefix of another is masked as the longer one" 1 "$O"
err_has "x-${LONG_STARS}-y.txt"
check "partly overlapping patterns are masked as their union" 1 "$O" \
	--pattern alpha-beta --pattern beta-gamma
err_has "p-****************-q.txt"
err_lacks "alpha"
err_lacks "gamma"

echo "== 6. history"
H="$WORK/history"
new_repo "$H"
printf '%s\n' "$SECRET" >"$H/old.txt"
git -C "$H" add old.txt
git -C "$H" commit -q -m "add old"
OLD="$(git -C "$H" rev-parse HEAD)"
git -C "$H" rm -q old.txt
git -C "$H" commit -q -m "remove old"
check "removed file passes the tree check" 0 "$H"
check "removed file is caught in history" 1 "$H" --all-history
err_has "file contents in history"
err_has "$OLD:old.txt:1"
err_lacks "paths in history"

M="$WORK/message"
new_repo "$M"
git -C "$M" commit -q --allow-empty -m "fix" -m "seen on $UPPER"
MSG="$(git -C "$M" rev-parse HEAD)"
check "commit message passes the tree check" 0 "$M"
check "commit message is caught in history" 1 "$M" --all-history
err_has "commit metadata"
err_has "$MSG (message, author or committer)"

A="$WORK/author"
new_repo "$A"
GIT_AUTHOR_EMAIL="me@${SECRET}.example" git -C "$A" commit -q --allow-empty -m "plain"
AUTH="$(git -C "$A" rev-parse HEAD)"
check "author email is caught in history" 1 "$A" --all-history
err_has "$AUTH (message, author or committer)"
# A .mailmap must not launder the raw email.
printf 'Test <test@example.com> <me@%s.example>\n' "$SECRET" >"$A/.mailmap"
check "mailmap does not hide the raw author email" 1 "$A" --all-history
err_has "$AUTH (message, author or committer)"

# A removed path whose bytes equal a file that stays (README.md) must still be
# found: git rev-list --objects names each blob only once.
DUP="$WORK/dup-path-history"
new_repo "$DUP"
printf 'hello\n' >"$DUP/${UPPER}.txt"
git -C "$DUP" add -A
git -C "$DUP" commit -q -m "add a copy"
git -C "$DUP" rm -q "${UPPER}.txt"
git -C "$DUP" commit -q -m "remove the copy"
check "removed path with the same bytes as a kept file" 1 "$DUP" --all-history
err_has "paths in history"
err_has "${STARS}.txt"

PH="$WORK/path-history"
new_repo "$PH"
printf 'fine\n' >"$PH/${UPPER}.txt"
git -C "$PH" add -A
git -C "$PH" commit -q -m "add"
git -C "$PH" rm -q "${UPPER}.txt"
git -C "$PH" commit -q -m "remove"
check "removed path is caught in history" 1 "$PH" --all-history
err_has "paths in history"

B="$WORK/refs"
new_repo "$B"
git -C "$B" branch "feature-${UPPER}"
check "ref name is caught in history mode" 1 "$B" --all-history
err_has "ref names"
err_has "refs/heads/feature-${STARS}"
git -C "$B" branch -D -q "feature-${UPPER}"
git -C "$B" tag -a v1 -m "built on $UPPER"
check "annotated tag message is caught" 1 "$B" --all-history
err_has "tag messages or taggers"
err_has "refs/tags/v1"

# Many commits: the history scan runs in chunks of 200.
MANY="$WORK/many"
new_repo "$MANY"
for i in $(seq 1 450); do
	git -C "$MANY" commit -q --allow-empty -m "c$i"
done
printf '%s\n' "$SECRET" >"$MANY/late.txt"
git -C "$MANY" add late.txt
git -C "$MANY" commit -q -m "late"
git -C "$MANY" rm -q late.txt
git -C "$MANY" commit -q -m "gone"
check "history over several chunks" 1 "$MANY" --all-history
err_has "late.txt:1"
err_has "453 commit(s) of history"

echo "== 7. extra patterns"
E="$WORK/extra"
new_repo "$E"
printf 'see %s\n' "$EXTRA" >"$E/notes.txt"
git -C "$E" add notes.txt
git -C "$E" commit -q -m "notes"
check "extra text is clean without --pattern" 0 "$E"
check "--pattern" 1 "$E" --pattern "$EXTRA"
err_has "notes.txt:1"
err_has "(9 pattern(s) checked)"
printf '# comment\n\n   \n%s\r\n' "$EXTRA" >"$WORK/patterns.txt"
check "--patterns-file (comments, blank and CRLF lines)" 1 "$E" --patterns-file "$WORK/patterns.txt"
err_has "(9 pattern(s) checked)"
printf '# only a comment\n' >"$WORK/empty-patterns.txt"
check "--patterns-file with no patterns adds none" 0 "$E" --patterns-file "$WORK/empty-patterns.txt"
out_has "(8 pattern(s) checked)"

echo "== 8. usage and setup errors"
check "unknown argument" 2 "$CLEAN" --bogus
err_has "unknown argument '--bogus'"
check "--pattern without a value" 2 "$CLEAN" --pattern
err_has "--pattern needs a value"
check "missing patterns file" 2 "$CLEAN" --patterns-file "$WORK/nope"
err_has "cannot read patterns file"
check "multi-line pattern" 2 "$CLEAN" --pattern $'a\nb'
err_has "more than one line"
for stars in '*' '***'; do
	check "pattern of only *s ($stars)" 2 "$CLEAN" --pattern "$stars"
	err_has "a pattern cannot consist only of '*'"
done
printf '**\n' >"$WORK/star-patterns.txt"
check "patterns file with a *-only line" 2 "$CLEAN" --patterns-file "$WORK/star-patterns.txt"
err_has "a pattern cannot consist only of '*'"
NOT_REPO="$WORK/not-a-repo"
mkdir "$NOT_REPO"
LABEL="outside a git repository"
status=0
(cd "$NOT_REPO" && GIT_CEILING_DIRECTORIES="$WORK" "$VERIFY") >"$OUT" 2>"$ERR" || status=$?
if [[ $status -eq 2 ]]; then pass "$LABEL (exit 2)"; else fail "$LABEL: want exit 2, got $status"; fi
err_has "not inside a git work tree"
check "--help" 0 "$CLEAN" --help
out_has "--all-history"

echo
if [[ "$FAILED" -gt 0 ]]; then
	printf '%d passed, %d failed\n' "$PASS" "$FAILED" >&2
	exit 1
fi
printf 'all %d checks passed\n' "$PASS"
