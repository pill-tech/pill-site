#!/bin/zsh -f
# Deploy public/ to Cloudflare Pages project "pill-site" (production, serves pill.dev).
# Usage: zsh -f ops/deploy.zsh                              production (needs `cf --profile main`)
#        PILL_SITE_BRANCH=preview zsh -f ops/deploy.zsh     preview deployment
#        PILL_SITE_DRY_RUN=1 zsh -f ops/deploy.zsh          check + print manifest, no upload
# Production deploys need a clean public/ at a commit on main (or an older main commit, for
# rollback), and upload public/ as committed at that commit, not the files on disk.
# PILL_SITE_FORCE=1 skips both: it deploys the working tree as it is, like a preview.
set -e
src=${0:A:h:h}
branch=${PILL_SITE_BRANCH:-main}
rev=()

if [[ $branch == main && $PILL_SITE_FORCE != 1 ]]; then
  if ! dirty=$(git -C $src status --porcelain --untracked-files=all -- public 2>&1); then
    print -u2 "deploy: cannot read git status of $src ($dirty); PILL_SITE_FORCE=1 to deploy anyway"
    exit 1
  fi
  if [[ -n $dirty ]]; then
    print -u2 "deploy: public/ has uncommitted or untracked changes; commit them first:"
    print -u2 -- $dirty
    exit 1
  fi
  # Resolve HEAD once: the commit checked here is the commit uploaded, even if HEAD moves.
  head=$(git -C $src rev-parse --verify --quiet 'HEAD^{commit}' 2>/dev/null) || head=
  if [[ -z $head ]] || ! git -C $src merge-base --is-ancestor $head refs/heads/main 2>/dev/null; then
    print -u2 "deploy: HEAD (${head[1,7]:-no commit}) is not on main; merge first," \
      "or PILL_SITE_BRANCH=preview for a preview"
    exit 1
  fi
  rev=(--git-rev $head)
fi

exec /usr/bin/python3 -I $src/ops/pages-deploy.py $src/public \
  --project pill-site \
  --account <cf-account-id> \
  --profile main \
  --branch $branch \
  $rev \
  ${PILL_SITE_DRY_RUN:+--dry-run}
