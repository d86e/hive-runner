# hive-runner

**English** · [简体中文](README.zh-CN.md)

[![CI](https://github.com/d86e/hive-runner/actions/workflows/ci.yml/badge.svg)](https://github.com/d86e/hive-runner/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Somebody has to start the agents. hive-run takes one round — triage conflicts, take the next cards, spawn one agent per card, verify the commit, record the result — and exits.**

It keeps no state of its own. A board of cards, a lease on the paths, and a merge-safe commit hook are separate concerns with plain CLI and JSON contracts; hive-run talks to whichever ones you run (the three below are the ones it was built with), and exits when the round is over.

> ~400 lines, zero dependencies, git >= 2.40

## One round

```
1. triage    moc status --json -> claim conflict/<id> -> resolve it first
2. take      hive-tasks ready --limit <free slots>
3. claim     hive-tasks claim (card CAS + path leases)
4. render    role prompt + goal + scope + recall + previous failure
5. spawn     dsh headless "<prompt>" (or claude -p, or --exec <script>)
6. heartbeat renew the card and the leases every 60% of the TTL
7. verify    exit 0 -> HEAD moved -> acceptance on a HEAD snapshot
8. record    done (with resultCommit) or fail (with the stderr tail)
9. cleanup   clear the timer, kill the process group, release what is left
```

## Install

```bash
npx hive-runner --help
# or from a checkout (no build step)
node bin/hive-run.js --once --agent worker-1
```

No absolute binary paths are required. The runner looks each Hive CLI up on `PATH`
by name and retries a missing one through `npx` from its published package
(`hive-tasks`, `hive-consensus`, `merge-on-commit`); the agent comes from
`--adapter dsh|claude|codex` (PATH, then `npx @deepseek-ai/dsh`,
`@anthropic-ai/claude-code`, `@openai/codex`) or from `--exec`. Set
`HIVE_TASKS_BIN` / `HIVE_BIN` / `MOC_BIN` only to pin a specific checkout; an
explicit path is used as given and never replaced. The first `npx` fallback needs
network access to populate the cache — install the CLIs globally on an offline
machine.

## 60-second demo

```bash
# a repository with hive-tasks installed and one card
hive-tasks add --title "auth takes an object" --scope src/auth.ts --acceptance "npm test -- auth"

hive-run --once --agent worker-1 --adapter claude
# [done] auth-takes-an-object-dea2

hive-tasks show auth-takes-an-object-dea2
#   state: done   verdict: pass   resultCommit: 4a1f2c9
```

## Options

| Flag | Meaning |
| --- | --- |
| --once / --watch | one round (default) or loop with backoff |
| --concurrency N | how many agents may run at once (default 3) |
| --max-tasks N | stop after N cards in a round |
| --role R | only take cards with this role |
| --timeout 15m | hard limit per agent; the whole process group is killed |
| --ttl 5m | claim and lease time, renewed at 60% |
| --adapter dsh\|claude\|codex | how to start an agent; PATH name first, then the adapter's npm package through `npx` |
| --exec PATH | run any executable with the prompt as its only argument; a PATH name or an absolute path, never replaced by npx |
| --shadow | agents write to a temp directory; the runner commits with moc |
| --in-place | run acceptance in the working tree instead of a HEAD snapshot |
| --no-triage | skip conflict resolution |
| --dry-run | render the prompts and claim nothing |
| --roles .hive/roles.yaml | role -> adapter/model/prompt map |
| --budget 200k | stop taking cards when the round has spent this many tokens |
| --max-attempts 2 | fail the card with the reason "attempt limit reached" once attempt reaches this |
| stats [--since 24h] | aggregate the event log |
| plan --goal "..." [--max-cards 50] [--apply] | run the queen, validate plan.json, create the cards (0 = unlimited) |

## Why it does not use worktrees

Worktrees solve merge correctness, and that is already merge-on-commit's job. The runner
keeps one checkout: leases keep two agents out of the same file, moc merges when they
meet anyway, and acceptance runs on a snapshot of HEAD (git archive + a node_modules
symlink, about 50 ms) so a test never sees another agent's half-finished edit.

## Who commits

The agent. The runner never writes code and never merges; it checks that HEAD moved and
that acceptance passes. An exit with no commit is a failure, which is stronger than any
self-reported completion.

Shadow mode is the one exception: the agent writes to a temp directory and the runner is
the only committer, through moc commit --set.

## Roles, budget and the queen

A role maps to an adapter, a model and a contract file:

```yaml
# .hive/roles.yaml
queen: { model: deepseek-pro,   prompt: .hive/roles/queen.md }
coder: { model: deepseek-flash, prompt: .hive/roles/coder.md }
tester: { model: deepseek-flash }
```

The contract file is injected at the top of the prompt. --budget stops the round once the
agents have reported that many tokens; --max-attempts stops a card that keeps failing:
once attempt reaches the limit the runner records fail with the reason "attempt limit
reached" instead of the agent's own reason, so the operator sees a terminal failure.

The queen is a role, not a service: hive-run plan --goal "..." spawns one planner that
writes plan.json, and the runner validates it before creating anything (every card needs a
title and an executable acceptance command, and the plan must not exceed --max-cards).
Without --apply it only prints the plan.

The planner is told to write fine-grained cards: one card is one independently verifiable
operation (one function, one endpoint, one page element, one migration, one test file),
because finer cards complete more often and fail less. Every card must carry an executable
acceptance command — no acceptance, no card — and each card must fit in under 15 minutes
with its implicit dependencies written in after. It is told to prefer 60 small cards over
6 big ones, but never to split one operation into meaningless micro-steps. --max-cards
defaults to 50; --max-cards 0 means unlimited: the prompt states no fixed cap and the
runner skips the length check.

```bash
hive-run plan --goal "auth takes an object" --file .hive/plan.json
hive-run plan --goal "..." --max-cards 0 --file .hive/plan.json --apply   # no card cap
hive-run stats --since 24h
```

## Limits

- Not a scheduler and not a daemon: run it from cron, CI, or a terminal.
- One checkout: heavy test suites that need isolation still want a worktree.
- The agent identity is whatever you pass: --agent, or HIVE_AGENT.
- Leases are advisory; the runner renews them but cannot stop a rogue writer.

## Works with

hive-run shells out to three CLIs. Nothing else is required, and any tool that speaks the
same commands can replace one:

| CLI | Commands used |
| --- | --- |
| a task board ([hive-tasks](https://github.com/d86e/hive-tasks)) | ready, claim, show, renew, done, fail |
| a coordination layer ([hive-consensus](https://github.com/d86e/hive-consensus)) | claim, release, renew, recall |
| a commit hook ([merge-on-commit](https://github.com/d86e/merge-on-commit)) | status, commit (shadow mode only) |

Each CLI is resolved as: its `HIVE_*_BIN` override, then its name on PATH, then
`npx -y -p <package> <name>`. The fallback means `npx hive-runner --once` works on a
machine where the Hive CLIs were never installed globally, at the cost of a one-time
npx download per missing CLI.

Each one is optional in the sense that the runner degrades: without a board there is
nothing to take, without a coordination layer there are no leases to renew, without the
commit hook triage is skipped.

## Design

- [SPEC.md](SPEC.md): the round contract, exit codes, environment variables.

## License

MIT
