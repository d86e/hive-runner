# hive-runner contract

Status: 1.5.0.

## 1. Scope

hive-run wraps other tools; it owns no repository state apart from the local event log it
writes for stats:

| It calls | To |
| --- | --- |
| merge-on-commit (moc) | read unresolved conflicts, commit in shadow mode |
| hive-consensus (hive) | announce/release conflict keys, renew path announcements, recall lessons |
| hive-tasks | ready, claim, show, renew, done, fail, list, plan |
| the repository | append .hive/events.jsonl; read the plan file written by the queen |

## 2. A round

~~~
triage -> take -> claim + spawn per task (concurrency batches) -> heartbeat -> verify -> record
~~~

Every round starts with triage unless --no-triage is set. The runner then asks hive-tasks
for ready tasks, filters them by --role, truncates them to --max-tasks, and works through
them in batches of --concurrency. Before each batch it checks the token budget: once the
round has spent --budget tokens no new batch is taken and a stopped result is recorded.

The round ends when every taken task has been recorded. --once exits after one round;
--watch repeats with backoff (1s doubling to 5s while no task finishes).

## 3. Triage

If moc status --json reports at least one conflict with resolved=false, and --no-triage is
not set:

1. hive claim conflict/<id> --agent <agent> --ttl <ttl> — the first unresolved conflict only;
2. spawn the resolver with the conflict prompt (with --dry-run, print it instead);
3. hive release conflict/<id>.

If the claim command fails, the conflict is skipped for this round. Announcements never
block another agent, so a conflict another agent is also working on is not refused; the
runner handles the first unresolved conflict and later rounds handle the rest. With
--dry-run the announcement is not released and lapses after --ttl.

## 4. Taking tasks

hive-tasks ready --json --limit max(2 * concurrency, 4), filtered by --role, truncated to
--max-tasks. Each task is claimed with hive-tasks claim --ttl <ttl> inside its batch; a
claim that exits non-zero is skipped (another runner holds the task, it is not ready, or
the board is in freeze mode) and a skipped result is recorded. A successful claim takes a
CAS on the task and announces its scope paths; announcements are informational and never
block another writer.

## 5. Prompt

The prompt carries: task id, title, role, the role contract file from .hive/roles.yaml,
goal, scope, acceptance, the previous failure reason, and the lessons hive recall returns
for the first scope entry that is not a resource: key (hive-consensus caps recall at five).
The finish rules are: edit only the scope paths, commit before exiting, do not call
hive-tasks done. Shadow mode replaces the finish rules with the output directory.

The role contract is inserted near the top of the prompt, after the task header. The role's
adapter and model override the CLI defaults.

The prompt is passed as one argv element. It is never interpolated into a shell string.

## 6. Process control

- Every agent runs in its own process group (detached).
- --timeout is a hard limit per agent. On expiry the whole group is killed with SIGKILL and
  the task fails with "timeout after <n>s". The same timeout bounds the acceptance command.
- On SIGINT/SIGTERM the runner kills every tracked group and exits 130/143.
- Heartbeat: every 60% of --ttl (with a 1s floor), renew the task claim (hive-tasks renew)
  and its scope announcements (hive renew). The timer is cleared when the spawn settles.

## 7. Verification

1. exit code must be 0;
2. HEAD must have moved since before the spawn (an agent that does not commit fails);
3. if the task has acceptance:
   - default: extract HEAD with git archive into a temporary directory, symlink
     node_modules, run the command there;
   - --in-place: run it in the working tree.
4. success records done with --sha HEAD and --verdict pass; failure records fail with a
   tail of stderr or the verification error.
5. when --max-attempts > 0 and the task's attempt count has reached it, the failure is
   recorded with the terminal reason "attempt limit reached" instead of the specific error.

Shadow mode inserts a step: after exit 0 and before the HEAD check, the runner collects
files from the temp directory and commits them with moc commit --set, then verification
continues as above.

## 8. Exit codes

| Code | Meaning |
| --- | --- |
| 0 | round finished, no task failed (also stats and a successful plan) |
| 1 | at least one task failed, or a fatal error (for example a missing, invalid or rejected plan) |
| 2 | invalid usage |
| 130 / 143 | interrupted (SIGINT / SIGTERM) |

A --watch run does not exit on its own; it returns to the loop after each round.

## 9. Environment

| Variable | Used for |
| --- | --- |
| HIVE_AGENT | identity when --agent is absent |
| HIVE_TASKS_BIN | hive-tasks executable (default: the PATH name `hive-tasks`, then `npx -y -p hive-tasks hive-tasks`) |
| HIVE_BIN | hive executable (default: the PATH name `hive`, then `npx -y -p hive-consensus hive`) |
| MOC_BIN | moc executable (default: the PATH name `moc`, then `npx -y -p merge-on-commit moc`) |
| HIVE_MODEL | set for the agent when the role configures a model |
| HIVE_SHADOW_DIR | set for the agent in shadow mode |
| FAKE_MODE | test fixture only |

An explicit path is used as given. A bare name resolves on PATH and, when it is one of the
known Hive CLIs or built-in adapters, falls back to npx; --exec never guesses a package.

## 10. Planning

hive-run plan --goal "..." spawns the queen role once; the queen writes a plan file
(default .hive/plan.json, override with --file or --plan-file) and is told not to modify
anything else in the repository. The plan is a non-empty JSON array of task objects:

| Field | Meaning |
| --- | --- |
| key | unique id, referenced by after |
| title | one independently verifiable operation |
| role | coder / tester / reviewer / architect |
| goal | what this task changes and why |
| scope | file paths, or resource keys such as resource:port:3000 |
| after | keys of tasks that must finish first; real ordering only |
| priority | ordering hint within the ready tasks |
| acceptance | shell command or assertion that proves this task worked; required |

The planner prompt includes the goal, the task limit (or the unlimited phrasing), the
repository root, and up to 40 existing tasks from hive-tasks list.

The runner validates the plan before creating anything: it must be a non-empty array,
every task needs a title and a non-empty acceptance command, and — unless the limit is
unlimited — the task count must not exceed --max-cards. A missing or invalid plan file and
a failed validation are fatal errors (exit 1); a missing --goal is a usage error (exit 2).

--max-cards defaults to 50. --max-cards 0 means unlimited: the planner prompt states no
fixed cap and the runner skips the length check. The plan must still be a non-empty array.

The queen is prompted for fine-grained tasks: one task is one independently verifiable
operation, every task carries an executable acceptance command, each task must fit in
under 15 minutes, implicit dependencies are written in after, and one operation must not
be split into meaningless micro-steps. Worked examples show a bad task next to three good
slices.

--dry-run prints the planner prompt and stops without spawning the planner. Without
--apply the runner prints the validated plan; with --apply it creates the tasks through
`hive-tasks plan --file <planFile>`.

## 11. Non-goals

- No scheduler, no queue of its own, no daemon, no UI.
- No branches, no worktrees, no merges.
- No retry policy: a failure is recorded and the task stays failed until it is retried or
  reopened on the board; the next round only takes ready tasks.
