#!/bin/zsh -f
# Deploy public/ to Cloudflare Pages project "pill-site" (production, serves pill.dev).
# Usage: zsh -f ops/deploy.zsh                              production (needs `cf --profile main`)
#        PILL_SITE_BRANCH=preview zsh -f ops/deploy.zsh     preview deployment
#        PILL_SITE_DRY_RUN=1 zsh -f ops/deploy.zsh          check + print manifest, no upload
# Production deploys need a clean public/ at a commit on main (or an older main commit, for
# rollback). PILL_SITE_FORCE=1 skips that check.
set -e
src=${0:A:h:h}
branch=${PILL_SITE_BRANCH:-main}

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
  if ! git -C $src merge-base --is-ancestor HEAD main 2>/dev/null; then
    print -u2 "deploy: HEAD ($(git -C $src rev-parse --short HEAD 2>/dev/null)) is not on main; merge first," \
      "or PILL_SITE_BRANCH=preview for a preview"
    exit 1
  fi
fi

exec /usr/bin/python3 -I $src/ops/pages-deploy.py $src/public \
  --project pill-site \
  --account <cf-account-id> \
  --profile main \
  --branch $branch \
  ${PILL_SITE_DRY_RUN:+--dry-run}
