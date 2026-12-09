# Changelog

## Unreleased

- docs: align README.md, README.zh-CN.md and SPEC.md with the current code — task terminology
  (no more "cards" in current docs), claim/TTL/heartbeat and hard-timeout behaviour, PATH/npx
  resolution and the optionality of the three CLIs, the plan default of 50 (0 = unlimited),
  existing-task context in the planner prompt, and the role contract / queen prompt details;
  remove unsupported size and performance claims and fix the stale demo output.

## [1.6.0] - 2026-12-09

### Added

- **`hive-run supervise [--once] [--concurrency N] [--role R] [--json]`**: one
  gate-aware one-shot round. It reconciles expired claims first, reads the board,
  computes the gate phase and dispatches only the cards that phase allows, so a
  repository's two gate labels (`gate:group`, `gate:overall`) turn the board into a
  release pipeline. Base cards run first; group gates run only once every base card is
  done; overall gates run only once every group gate is done; after the overall gates a
  release is ready and nothing is dispatched. A failed card is not done and keeps
  blocking the next gate, and a repository with no overall gate reports `no-overall`
  instead of silently releasing. Triage runs only in the base phase.

### Tests

- New `test/supervise.test.mjs` covers gate detection, every phase transition, the
  release-ready and `no-overall` outcomes and the one-shot round.

## [1.5.0] - 2026-12-04

### Changed

- **plan --max-cards** defaults to 50 (was 8). `--max-cards 0` means unlimited: the
  planner prompt states no fixed cap and the runner skips the card-count check, while
  still requiring a non-empty array.
- **Planner and re-slice prompts** are rewritten around fine-grained cards. One card is
  one independently verifiable operation or functional point (a single function, endpoint,
  page element, migration or test file); finer cards complete more often and fail less.
  Every card must carry an executable acceptance command — no acceptance means no card —
  each card must fit in under 15 minutes, implicit dependencies go in `after`, and one
  operation must not be split into meaningless micro-steps. Worked examples show a bad
  card ("implement the user system") next to three good slices.
- README (en + zh-CN), SPEC and the usage text describe the new plan limit, the unlimited
  mode, and the granularity/acceptance rules.

### Tests

- New unit tests cover the default limit (50), `--max-cards 0` (unlimited), the skipped
  length check, the still-rejected card without acceptance, and the granularity rules and
  worked examples in the planner and re-slice prompts.
- An end-to-end plan test accepts 60 cards with `--max-cards 0`, rejects the same plan
  under the default cap, and rejects a card without acceptance.
- Runner integration fixtures now pass `--acceptance` on every card, matching the task
  board rule that a dispatchable card must state how it is judged.

### Published

- npm: `hive-runner@1.5.0` on 2026-12-04.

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
