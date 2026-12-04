#!/bin/sh
# Fake coding agent for the test suite: behaviour comes from FAKE_MODE.
prompt="$1"
echo "$prompt" > .fake-prompt.md

mode="$FAKE_MODE"
[ -z "$mode" ] && mode=commit

case "$mode" in
  commit)
    echo "work" >> src/a.ts
    git add -A && git commit -qm "fake agent work"
    ;;
  record)
    echo "$HIVE_MODEL" > .fake-model
    echo "work" >> src/a.ts
    git add -A && git commit -qm "fake agent work"
    ;;
  spend)
    echo '{"usage":{"total_tokens":100}}'
    echo "work" >> src/a.ts
    git add -A && git commit -qm "fake agent work"
    ;;
  nocommit)
    echo "thought about it" > /dev/null
    ;;
  fail)
    echo "boom" >&2
    exit 3
    ;;
  slow)
    sleep 30
    ;;
  shadow)
    mkdir -p "$HIVE_SHADOW_DIR/src"
    echo "shadow work" > "$HIVE_SHADOW_DIR/src/a.ts"
    ;;
  plan)
    mkdir -p .hive
    printf '%s' "$FAKE_PLAN" > .hive/plan.json
    ;;
  *)
    echo "unknown FAKE_MODE: $mode" >&2
    exit 9
    ;;
esac
