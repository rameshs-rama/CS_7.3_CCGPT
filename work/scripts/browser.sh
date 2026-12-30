#!/usr/bin/env bash
# Every browser check against freshly reset test and demo records. The checks share those records, so the order matters.
set -uo pipefail
cd "$(dirname "$0")/.."
export PHOENIX_DESK=http://127.0.0.1:8482 PHOENIX_DEMO=http://127.0.0.1:8481
fresh(){ ./scripts/stack.sh reset test >/dev/null & ./scripts/stack.sh reset demo >/dev/null & wait; }
bad=0
together(){ local pids=(); for s in "$@"; do { timeout "${LONG:-260}" node "browser/$s.cjs" | grep -A6 'FAIL\|passed,'; exit "${PIPESTATUS[0]}"; } & pids+=($!); done; for p in "${pids[@]}"; do wait "$p" || bad=1; done; }
fresh; together followups; together slow
together session # opens many pages at once: it needs the machine to itself
together new-query tickets
together admin masters customers
fresh; together requests
fresh; together logistics
fresh; together owner-rules
fresh; together my-work; together inbox calls
fresh; together connections
fresh; together knowledge; together automation # the last one pauses AI drafts
fresh; together reviews
fresh; together insights; together ai-insights
fresh; together exports
fresh; together developer; fresh
LONG=420; together roles # 384 menu outcomes
fresh; together onscreen; fresh; exit $bad
