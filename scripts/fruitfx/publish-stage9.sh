#!/usr/bin/env bash
set -euo pipefail
data=assets/lmm/chess/fruit-lab-data
for name in "$@"; do
  case "$name" in screen-assessment.json|screen-tournament.json|selection.json|confirm-assessment.json|confirm-tournament.json) ;; *) exit 2 ;; esac
  git add "$data/stage9/$name"
done
git config user.name "Fruit-FX automation"
git config user.email "actions@users.noreply.github.com"
git diff --cached --quiet && exit 0
git commit -m "Fruit-FX stage 9: publish verified $1"
for n in 1 2 3; do
  git fetch origin main
  for f in assets/lmm/chess/corpus/manifest.json "$data/full/manifest.json" "$data/full/ablation.json" "$data/tournament.json" "$data/stage2/assessment.json" "$data/stage2/tournament.json" "$data/stage3/assessment.json" "$data/stage3/tournament.json" "$data/stage4/tournament.json" "$data/stage5/assessment.json" "$data/stage5/tournament.json" "$data/stage5/fit.json" "$data/stage6/assessment.json" "$data/stage6/tournament.json" "$data/stage7/assessment.json" "$data/stage7/tournament.json" "$data/stage8/assessment.json" "$data/stage8/tournament.json"; do
    test "$(git show origin/main:"$f" | sha256sum | cut -d' ' -f1)" = "$(sha256sum "$f" | cut -d' ' -f1)"
  done
  git rebase origin/main
  git push origin HEAD:main && exit 0
  sleep 3
done
exit 1
