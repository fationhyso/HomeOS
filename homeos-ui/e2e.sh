#!/bin/sh
# Builds once, then runs the browser tests in parallel containers, each with its own fake engine.
# Usage: ./e2e.sh [browser...]   (default: chromium)
cd "$(dirname "$0")" || exit 1
./run npx tsc --noEmit && ./run npx vite build --logLevel warn || exit 1
export RUN_IMAGE=mcr.microsoft.com/playwright:v1.66.1-noble RUN_ARGS="--ipc=host"
status=0
for browser in "${@:-chromium}"; do
  pids=""
  for part in 1 2; do
    ./run npx playwright test --project="$browser" --shard=$part/2 --output="test-results/$browser-$part" > "test-results-$browser-$part.log" 2>&1 &
    pids="$pids $!"
  done
  for pid in $pids; do wait "$pid" || status=1; done
  for part in 1 2; do echo "== $browser $part/2"; grep -E "^ +[0-9]+\) |Error:|Expected|Received|passed|failed|flaky" "test-results-$browser-$part.log" | cut -c1-180; done
done
exit $status
