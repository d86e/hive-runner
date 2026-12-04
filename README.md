# hive-runner

**English** · [简体中文](README.zh-CN.md)

[![CI](https://github.com/d86e/hive-runner/actions/workflows/ci.yml/badge.svg)](https://github.com/d86e/hive-runner/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Somebody has to start the agents. hive-run takes one round — triage conflicts, take the next tasks, spawn one agent per task, verify the commit, record the result — and exits.**

It keeps no state of its own, only the local event log it writes for `stats` (`.hive/events.jsonl`). A task board, path announcements, and a merge-safe commit hook are separate concerns with plain CLI and JSON contracts; hive-run talks to whichever ones you run (the three below are the ones it was built with), and exits when the round is over. For a round, the task board is the one piece it cannot run without.

> ~1,100 lines, zero dependencies, Node.js >= 22.19 and git

## One round

```
1. triage    moc status --json -> claim conflict/<id> (announce) -> resolve it first
2. take      hive-tasks ready --json --limit max(2 * concurrency, 4)
3. claim     hive-tasks claim --ttl ... (task CAS, then announces the scope paths)
4. render    role contract + goal + scope + recalled lessons + previous failure
5. spawn     dsh headless "<prompt>" (or claude -p, codex exec, or --exec <script>)
6. heartbeat renew the task claim and its path announcements every 60% of the TTL
7. verify    exit 0 -> HEAD moved -> acceptance on a HEAD snapshot
8. record    done (with resultCommit) or fail (with a reason)
9. cleanup   clear the heartbeat timer, remove the shadow directory, kill the process group
             on timeout or SIGINT/SIGTERM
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
# a repository with hive-tasks installed and one task
hive-tasks add --title "auth takes an object" --scope src/auth.ts --acceptance "npm test -- auth"
# auth-takes-an-object-a117  [pending]  auth takes an object

hive-run --once --agent worker-1 --adapter claude
# [done] auth-takes-an-object-a117

hive-tasks show auth-takes-an-object-a117
# auth-takes-an-object-a117  [done]  auth takes an object
#   role: worker   owner: -   attempt: 1
#   scope: src/auth.ts
```

## Options

| Flag | Meaning |
| --- | --- |
| --once / --watch | one round (default), or keep taking rounds with backoff (1s doubling to 5s while no task finishes) |
| --concurrency N | how many agents may run at once (default 3) |
| --max-tasks N | stop after N tasks in a round |
| --role R | only take tasks with this role |
| --agent NAME | identity for claims and events (default: HIVE_AGENT) |
| --timeout 15m | hard timeout per agent (the whole process group is killed) and per acceptance command |
| --ttl 5m | task-claim and path-announcement TTL; the heartbeat renews at 60% |
| --adapter dsh\|claude\|codex | how to start an agent; PATH name first, then the adapter's npm package through `npx` |
| --exec PATH | run any executable with the prompt as one argv element; a PATH name or an absolute path, never replaced by npx |
| --shadow | the agent writes to a temp directory; the runner commits those files through `moc commit --set` |
| --in-place | run acceptance in the working tree instead of a HEAD snapshot |
| --no-triage | skip conflict resolution |
| --dry-run | render the prompts without spawning an agent; claims taken before rendering are left to expire |
| --roles .hive/roles.yaml | role -> adapter/model/prompt map |
| --budget 200k | stop taking tasks when the round has spent this many tokens |
| --max-attempts 2 | fail the task with the reason "attempt limit reached" once its attempt count reaches this; 0 disables the cap |
| --json | print JSON instead of text for round results and `stats` |
| stats [--since 24h] [--json] | aggregate `.hive/events.jsonl` |
| plan --goal "..." [--file .hive/plan.json] [--max-cards 50] [--apply] | run the queen, validate the plan, create the tasks (`--max-cards 0` = unlimited) |

## Why it does not use worktrees

Worktrees solve merge correctness, and that is already merge-on-commit's job. The runner
keeps one checkout: a task claim is a CAS on the board, so only one runner takes a task;
path announcements make overlapping writes visible, and moc reconciles the commits when
agents do overlap; acceptance runs on a snapshot of HEAD (git archive + a node_modules
symlink) so a test never sees another agent's half-finished edit.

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
queen: { model: deepseek-pro }
coder: { model: deepseek-flash, prompt: .hive/roles/coder.md }
tester: { model: deepseek-flash }
```

For a task, the role's contract file is inserted near the top of the prompt; the role's
adapter and model override the CLI defaults. The `queen` role supplies the planner's
adapter and model, but the planner prompt is fixed — a `prompt` entry on `queen` has no
effect.

--budget stops the round once the agents have reported that many tokens; --max-attempts
stops a task that keeps failing: once its attempt count reaches the limit the runner
records fail with the reason "attempt limit reached" instead of the agent's own reason, so
the operator sees a terminal failure.

The queen is a role, not a service: hive-run plan --goal "..." spawns one planner that
writes plan.json, and the runner validates it before creating anything (every task needs a
title and an executable acceptance command, and the plan must not exceed --max-cards).
Without --apply it only prints the plan.

The planner is told to write fine-grained tasks: one task is one independently verifiable
operation (one function, one endpoint, one page element, one migration, one test file),
because finer tasks complete more often and fail less. Every task must carry an executable
acceptance command — no acceptance, no task — and each task must fit in under 15 minutes
with its implicit dependencies written in after. It is told to prefer 60 small tasks over
6 big ones, but never to split one operation into meaningless micro-steps. The prompt also
lists up to 40 existing tasks so the planner does not plan work that is already on the
board. --max-cards defaults to 50; --max-cards 0 means unlimited: the prompt states no
fixed cap and the runner skips the length check.

```bash
hive-run plan --goal "auth takes an object" --file .hive/plan.json
hive-run plan --goal "..." --max-cards 0 --file .hive/plan.json --apply   # no task cap
hive-run stats --since 24h
```

## Limits

- Not a scheduler and not a daemon: run it from cron, CI, or a terminal.
- One checkout: heavy test suites that need isolation still want a worktree.
- The agent identity is whatever you pass: --agent, or HIVE_AGENT.
- Every run has a hard timeout: at --timeout the whole process group is killed and the task
  is recorded failed with a timeout reason.
- Claims carry a TTL: the heartbeat renews the task claim and its path announcements at 60%
  of --ttl, and if the runner dies they lapse after the TTL. Path announcements are
  informational and never block another writer.

## Works with

hive-run shells out to three Hive CLIs; Node.js >= 22.19 and git are the only other
requirements. Any tool that speaks the same commands can replace one:

| CLI | Commands used |
| --- | --- |
| a task board ([hive-tasks](https://github.com/d86e/hive-tasks)) | ready, claim, show, renew, done, fail, list, plan |
| a coordination layer ([hive-consensus](https://github.com/d86e/hive-consensus)) | claim, release, renew, recall |
| a commit hook ([merge-on-commit](https://github.com/d86e/merge-on-commit)) | status, commit (shadow mode only) |

Each CLI is resolved as: its `HIVE_*_BIN` override, then its name on PATH, then
`npx -y -p <package> <name>`. The fallback means `npx hive-runner --once` works on a
machine where the Hive CLIs were never installed globally, at the cost of a one-time
npx download per missing CLI.

hive-tasks is required: every round asks it for ready tasks, and a failure there ends the
round with an error. The other two degrade: without a coordination layer no lessons are
recalled and the heartbeat's renew calls fail silently; without the commit hook triage is
skipped and shadow mode cannot commit.

## Design

- [SPEC.md](SPEC.md): the round contract, exit codes, environment variables, and the
  planning schema.

## License

MIT
