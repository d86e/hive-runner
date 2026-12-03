# Changelog

## [1.1.0] - 2026-12-03

### Added

- Shadow mode (--shadow): the agent writes to a temporary directory and the runner is the
  only committer, through moc commit --set.
- --exec PATH: run any executable with the prompt as its only argument, for harnesses
  beyond the built-in adapters.
- Process groups: agents run detached; a timeout or SIGINT/SIGTERM kills the whole group,
  including grandchildren such as npm test.
- Prompt delivery is argv-only, never a shell string, so code snippets in a prompt cannot
  be interpreted.

## [1.0.0] - 2026-12-03

### Added

- One round: triage recorded conflicts, take ready cards, claim them with hive-tasks,
  spawn one agent per card, verify, record.
- Prompt hydration: card goal, scope, acceptance, previous failure reason, hive recall.
- Heartbeat: renew card and leases every 60% of the TTL.
- Verification on a HEAD snapshot (git archive + node_modules symlink), --in-place escape.
- --once / --watch with backoff, --concurrency, --max-tasks, --role, --timeout, --ttl,
  --adapter dsh|claude|codex, --dry-run, --no-triage, --json.
- Events in .hive/events.jsonl for every run.
