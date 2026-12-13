#!/usr/bin/env bash
# Read-only check that no internal names, local paths or private IDs are in the
# repository (the one that holds the current directory).
#
#   scripts/verify-oss-hygiene.sh                 tracked files (working tree and index)
#                                                 and their paths
#   scripts/verify-oss-hygiene.sh --all-history   also every commit reachable from any
#                                                 ref: file contents and paths, commit
#                                                 messages, author and committer names
#                                                 and emails, ref names and tag messages
#
#   --pattern TEXT        also look for TEXT (repeatable)
#   --patterns-file FILE  also look for each line of FILE (blank lines and lines
#                         starting with # are skipped)
#
# Matching is case-insensitive and literal, binary files included. Matches are
# reported as locations with a count, and any pattern inside a reported path,
# ref name or line is masked with *, so the output is safe to show in a public
# CI log. Reflogs and unreachable objects are
# not checked; check a fresh clone after a history rewrite.
#
# The built-in patterns are stored base64-encoded so that this file does not
# match itself. That keeps them out of plain-text search; it is not secrecy.
#
# Exit codes: 0 nothing found, 1 something found, 2 usage or setup error.

set -euo pipefail

BUILTIN_PATTERNS_B64=(
	YXJkdWQ=
	YXJkdWRlaXNlcGlj
	Y2RiNjE3MjkyMTNjYzAxODhkMWMzOWZkMjEwZmNlMWI=
	M2ZlYzBiYjMtMjM5ZC00MzgzLTk3YTktYWIzMTRjYTRlMTg4
	Z21rdGVj
	cm9ib2I=
	Y29tLmFyZHVk
	RXh0ZXJuYWxTU0Q=
)

# Never let replace refs or grafts change the history being checked.
export GIT_NO_REPLACE_OBJECTS=1

die() {
	printf 'error: %s\n' "$*" >&2
	exit 2
}

usage() {
	sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
}

all_history=0
extra=()
extra_files=()
while [[ $# -gt 0 ]]; do
	case "$1" in
	--all-history) all_history=1 ;;
	--pattern)
		[[ $# -ge 2 ]] || die "--pattern needs a value"
		extra+=("$2")
		shift
		;;
	--patterns-file)
		[[ $# -ge 2 ]] || die "--patterns-file needs a value"
		[[ -f "$2" && -r "$2" ]] || die "cannot read patterns file '$2'"
		extra_files+=("$2")
		shift
		;;
	-h | --help)
		usage
		exit 0
		;;
	*) die "unknown argument '$1' (see --help)" ;;
	esac
	shift
done

top="$(git rev-parse --show-toplevel 2>/dev/null)" || die "not inside a git work tree"
cd "$top"

work="$(mktemp -d)" || die "could not create a temporary directory"
trap 'rm -rf "$work"' EXIT
patterns="$work/patterns"
: >"$patterns"

decode() {
	# GNU and BSD/macOS base64 both accept --decode.
	printf '%s' "$1" | base64 --decode 2>/dev/null || die "built-in pattern '$1' is not base64"
}
add_pattern() {
	# Patterns are single lines: a newline would split one pattern into two.
	local p=$1
	[[ -n "$p" ]] || return 0
	[[ "$p" != *$'\n'* && "$p" != *$'\r'* ]] || die "a pattern spans more than one line"
	# Masked output is all *s: a *-only pattern would match its own mask.
	[[ "$p" == *[!*]* ]] || die "a pattern cannot consist only of '*'"
	printf '%s\n' "$p" >>"$patterns"
}

for b in "${BUILTIN_PATTERNS_B64[@]}"; do
	p="$(decode "$b")" || exit 2
	[[ -n "$p" ]] || die "built-in pattern '$b' decodes to nothing"
	add_pattern "$p"
done
for p in ${extra[@]+"${extra[@]}"}; do
	add_pattern "$p"
done
for f in ${extra_files[@]+"${extra_files[@]}"}; do
	while IFS= read -r line || [[ -n "$line" ]]; do
		line="${line%$'\r'}"
		[[ -z "${line//[[:space:]]/}" || "$line" == \#* ]] && continue
		add_pattern "$line"
	done <"$f"
done
count="$(wc -l <"$patterns" | tr -d ' ')"
[[ "$count" -gt 0 ]] || die "no patterns to check"

found=0
out="$work/out"
# mask: replaces with * every byte that any pattern matches, case-insensitively.
# Every pattern is searched in the unmodified (lowercased) line and its matches
# marked in a bitmap, so overlapping patterns (one a prefix of another, or two
# that share a middle) are masked as their full union and nothing leaks.
mask() {
	LC_ALL=C awk -v pf="$patterns" '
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

# report KIND: prints the location lines in $out, masked, under KIND.
report() {
	local kind=$1 line any=0
	mask <"$out" >"$out.masked" || die "awk failed"
	while IFS= read -r line; do
		[[ -n "$line" ]] || continue
		if [[ $any -eq 0 ]]; then
			printf '%s:\n' "$kind" >&2
			any=1
		fi
		printf '  %s\n' "$line" >&2
	done <"$out.masked"
	if [[ $any -eq 1 ]]; then
		found=1
	fi
	return 0
}

# grep_git ARGS...: git grep -c over the patterns; prints "[rev:]path:count".
# git grep exits 1 when nothing matches, which is the good case here.
grep_git() {
	local status=0
	git -c grep.fallbackToNoIndex=false grep --text -i -F -c -f "$patterns" "$@" || status=$?
	[[ $status -le 1 ]] || die "git grep failed (exit $status)"
}

# Literal, case-insensitive line match against the patterns; prints matching lines.
grep_lines() {
	local status=0
	LC_ALL=C grep -a -i -F -f "$patterns" || status=$?
	[[ $status -le 1 ]] || die "grep failed (exit $status)"
}

# 1. Tracked files: the working tree, then the index (staged content that the
# working tree may since have changed back), then their paths.
grep_git -- >"$out"
report "tracked file contents (path:matching lines)"
grep_git --cached -- >"$out"
report "staged file contents (path:matching lines)"
git ls-files -z | tr '\0' '\n' | grep_lines >"$out"
report "tracked file paths"

if [[ $all_history -eq 1 ]]; then
	revs="$work/revs"
	git rev-list --all >"$revs" || die "git rev-list --all failed"
	n="$(wc -l <"$revs" | tr -d ' ')"

	# 2. Every reachable commit's files, 200 commits per git grep.
	: >"$out"
	chunk=()
	while IFS= read -r rev; do
		chunk+=("$rev")
		if [[ ${#chunk[@]} -ge 200 ]]; then
			grep_git "${chunk[@]}" -- >>"$out"
			chunk=()
		fi
	done <"$revs"
	if [[ ${#chunk[@]} -gt 0 ]]; then
		grep_git "${chunk[@]}" -- >>"$out"
	fi
	report "file contents in history (commit:path:matching lines)"

	# 3. Every path any reachable commit has added, changed or removed (merges
	# against each parent, root commits against the empty tree). git rev-list
	# --objects is not enough: it names each blob once, so a path whose bytes
	# match another path's would be missed. Git tracks no empty folders, so
	# every folder name is part of some file path.
	git log --all -m --root --no-renames --no-show-signature --name-only -z --format= \
		>"$work/paths" || die "git log failed"
	tr '\0' '\n' <"$work/paths" | awk 'NF' | LC_ALL=C sort -u | grep_lines >"$out"
	report "paths in history"

	# 4. Commit messages and identities (raw, never mailmapped): one line per commit.
	git log --all --no-use-mailmap --no-show-signature -z \
		--format='%H %an <%ae> %cn <%ce> %B' >"$work/log" || die "git log failed"
	tr '\n\r' '  ' <"$work/log" | tr '\0' '\n' | grep_lines | cut -d' ' -f1 |
		sed 's/$/ (message, author or committer)/' >"$out"
	report "commit metadata"

	# 5. Ref names, then annotated tag messages and taggers.
	git for-each-ref --format='%(refname)' >"$work/refs" || die "git for-each-ref failed"
	grep_lines <"$work/refs" >"$out"
	report "ref names"
	: >"$out"
	while IFS= read -r ref; do
		[[ "$ref" == refs/tags/* ]] || continue
		git for-each-ref --format='%(contents)%(taggername)%(taggeremail)' "$ref" >"$work/tag" ||
			die "git for-each-ref failed for $ref"
		grep_lines <"$work/tag" >"$work/tag.hits"
		if [[ -s "$work/tag.hits" ]]; then
			printf '%s\n' "$ref" >>"$out"
		fi
	done <"$work/refs"
	report "tag messages or taggers"
	scope="tracked files and $n commit(s) of history"
else
	scope="tracked files"
fi

if [[ $found -ne 0 ]]; then
	printf 'error: found internal names, paths or IDs in %s (%d pattern(s) checked)\n' \
		"$scope" "$count" >&2
	exit 1
fi
printf 'ok: no internal names, paths or IDs in %s (%d pattern(s) checked)\n' "$scope" "$count"
