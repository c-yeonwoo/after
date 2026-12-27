#!/usr/bin/env bash
# Temporary: repeat the real flow for 21 minutes and report every sheet opening.
start=$SECONDS
run=0
while [ $((SECONDS - start)) -lt 1260 ]; do
  run=$((run + 1))
  echo "DIAG run $run at $((SECONDS - start))s trace=$DIAGNOSE_TRACE"
  timeout 420 node scripts/test-full-cycle.mjs 2>&1 | grep -E "^(FAIL|DIAG|Error|PASS (f1 evaluates|male reads reason))|^  "
done
echo "DIAG loop finished after $run runs"
exit 1
