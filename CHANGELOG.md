# Changelog

## [1.4.0] - 2026-12-04

### Changed

- **--max-attempts** records `hive-tasks fail --reason "attempt limit reached"` when a
  card reaches the attempt limit. hive-tasks 1.6.0 has no blocked state, so a card that
  keeps failing stays failed with a terminal reason instead of moving to a separate state.

### Tests

- The attempt-limit scenario now asserts a failed card with the reason "attempt limit
  reached" instead of a blocked card with "re-slice".

### Published

- npm: `hive-runner@1.4.0` on 2026-12-04.

## [1.3.0] - 2026-12-04

### Added

- **plan**: a queen role that writes plan.json. The runner validates it (an acceptance
  command on every card, at most --max-cards) and only creates cards with --apply.
- **stats**: aggregate .hive/events.jsonl (runs, success rate, average duration, tokens,
  slowest cards, triage count), with --since and --json.
- **roles.yaml**: role -> adapter/model/prompt/args, loaded at start; a role contract
  file is injected into the prompt.
- **--budget**: token ceiling for a round; agents that report usage are counted, and the
  round stops taking cards when it is reached.
- **--max-attempts**: a card that keeps failing is blocked with the reason "re-slice"
  instead of being retried forever.
- Events now carry tokens per run.

## [1.1.1] - 2026-12-03

### Changed

- README rewritten to describe hive-runner as a standalone tool. Removed the framing that
  presented it as the missing piece of a swarm; the sibling CLIs are listed as
  integrations, each replaceable by anything that speaks the same commands.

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
