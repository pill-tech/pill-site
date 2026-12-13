#!/usr/bin/env bash
# Fails when any commit above the cutoff has an author or committer email that
# is not exactly ALLOWED_EMAIL. The cutoff commit and its ancestors (history
# from before this rule existed) are not checked.
#
# CUTOFF_SHA: unset, the default below, the last commit made before this rule
# (it and its three ancestors predate the noreply address). Set to the empty
# string, every commit is checked (full-history mode). Once the history has been
# rewritten so every commit carries ALLOWED_EMAIL, the default SHA no longer
# exists: change the default to "" so the whole history is checked from then on.
#
# The commits checked depend on GITHUB_EVENT_NAME:
#   pull_request  PR_HEAD_SHA, minus PR_BASE_SHA and the cutoff. GitHub's
#                 synthetic merge commit (the checked-out HEAD) is never read.
#   push          PUSH_AFTER_SHA minus the cutoff: every commit above the
#                 cutoff, not only the pushed ones. The push's before SHA is
#                 never subtracted, so a cancelled, skipped ([skip ci]) or
#                 failed earlier run cannot leave a bad commit unchecked.
#   anything else HEAD minus the cutoff (local runs).
#
# Needs the full history (actions/checkout with fetch-depth: 0); a shallow
# clone is a setup error even when it contains the cutoff.
# Exit codes: 0 all commits match, 1 a commit does not match, 2 setup error.

set -euo pipefail

ALLOWED_EMAIL="${ALLOWED_EMAIL:-12951142+Abdullah1738@users.noreply.github.com}"
CUTOFF_SHA="${CUTOFF_SHA-3ab81be640d18062acf385226eb5c778e8bb18d7}"
ZERO_SHA="0000000000000000000000000000000000000000"

# Never let replace refs rewrite the commits being checked.
export GIT_NO_REPLACE_OBJECTS=1

die() {
	printf 'error: %s\n' "$*" >&2
	exit 2
}

is_sha() {
	[[ "$1" =~ ^[0-9a-f]{40}$ || "$1" =~ ^[0-9a-f]{64}$ ]]
}

is_zero_sha() {
	[[ "$1" == "$ZERO_SHA" || "$1" =~ ^0{64}$ ]]
}

# resolve_commit NAME VALUE: prints the full commit SHA, or exits 2.
resolve_commit() {
	local name=$1 value=$2 resolved
	[[ -n "$value" ]] || die "$name is empty"
	is_sha "$value" || die "$name is not a full lowercase commit SHA: '$value'"
	resolved="$(git rev-parse --verify --quiet "${value}^{commit}")" ||
		die "$name ($value) is not a commit in this clone"
	printf '%s\n' "$resolved"
}

[[ -n "$ALLOWED_EMAIL" ]] || die "ALLOWED_EMAIL is empty"
git rev-parse --git-dir >/dev/null 2>&1 || die "not inside a git repository"

# exclude: the cutoff as a negative revision, or nothing in full-history mode.
exclude=()
if [[ -n "$CUTOFF_SHA" ]]; then
	is_sha "$CUTOFF_SHA" || die "CUTOFF_SHA is not a full lowercase commit SHA: '$CUTOFF_SHA'"
	if ! git cat-file -e "${CUTOFF_SHA}^{commit}" 2>/dev/null; then
		die "cutoff commit $CUTOFF_SHA is not in this clone; check out the full history (actions/checkout with fetch-depth: 0), or, if the history was rewritten, set CUTOFF_SHA=\"\" (full-history mode)"
	fi
	exclude=("^$CUTOFF_SHA")
fi
# A shallow clone can hold the cutoff (or, in full-history mode, look complete)
# yet cut off older commits, which git rev-list and git log would then silently skip.
if [[ "$(git rev-parse --is-shallow-repository)" != "false" ]]; then
	die "shallow clone detected; check out the full history (actions/checkout with fetch-depth: 0)"
fi

event="${GITHUB_EVENT_NAME:-}"
range=()
case "$event" in
pull_request)
	base="$(resolve_commit PR_BASE_SHA "${PR_BASE_SHA:-}")"
	head="$(resolve_commit PR_HEAD_SHA "${PR_HEAD_SHA:-}")"
	range=("$head" "^$base" ${exclude[@]+"${exclude[@]}"})
	;;
push)
	after_raw="${PUSH_AFTER_SHA:-}"
	[[ -n "$after_raw" ]] || die "PUSH_AFTER_SHA is empty"
	is_zero_sha "$after_raw" && die "PUSH_AFTER_SHA is all zeros (branch deletion); nothing to check"
	after="$(resolve_commit PUSH_AFTER_SHA "$after_raw")"
	range=("$after" ${exclude[@]+"${exclude[@]}"})
	;;
*)
	head="$(git rev-parse --verify --quiet 'HEAD^{commit}')" || die "HEAD does not point to a commit"
	range=("$head" ${exclude[@]+"${exclude[@]}"})
	;;
esac

# Validates the range and gives the count the parsed output must match.
expected="$(git rev-list --count "${range[@]}")" ||
	die "git rev-list could not walk the range ${range[*]}"

log_file="$(mktemp)" || die "could not create a temporary file"
trap 'rm -f "$log_file"' EXIT

# Raw emails only (%ae/%ce, never the mailmapped %aE/%cE, and mailmap off):
# a .mailmap in the checked tree must not be able to rewrite them. Fields are
# NUL-terminated; git adds a newline between commits. --no-show-signature
# keeps a local log.showSignature from mixing gpg output into the fields.
git log --no-use-mailmap --no-show-signature --format='%H%x00%ae%x00%ce%x00' \
	"${range[@]}" >"$log_file" || die "git log failed for the range ${range[*]}"

checked=0
bad=0
while IFS= read -r -d '' sha && IFS= read -r -d '' author_email &&
	IFS= read -r -d '' committer_email; do
	sha="${sha#$'\n'}"
	is_sha "$sha" || die "could not parse git log output near '$sha'"
	checked=$((checked + 1))
	if [[ "$author_email" != "$ALLOWED_EMAIL" || "$committer_email" != "$ALLOWED_EMAIL" ]]; then
		bad=$((bad + 1))
		printf 'commit %s: author <%s>, committer <%s>; expected <%s> for both\n' \
			"$sha" "$author_email" "$committer_email" "$ALLOWED_EMAIL" >&2
	fi
done <"$log_file"

if [[ "$checked" -ne "$expected" ]]; then
	die "parsed $checked commit(s) from git log but git rev-list counted $expected"
fi

if [[ "$bad" -gt 0 ]]; then
	printf 'error: %d of %d commit(s) have an author or committer email other than <%s>\n' \
		"$bad" "$checked" "$ALLOWED_EMAIL" >&2
	exit 1
fi

printf 'ok: verified %d commit(s) match %s\n' "$checked" "$ALLOWED_EMAIL"
