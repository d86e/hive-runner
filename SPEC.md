# hive-runner contract (draft)

Status: 1.5.0.

## 1. Scope

hive-run wraps other tools; it owns no state:

| It calls | To |
| --- | --- |
| merge-on-commit (moc) | read unresolved conflicts, commit in shadow mode |
| hive-consensus (hive) | claim/release conflict keys, renew leases, recall lessons |
| hive-tasks | ready, claim, show, renew, done, fail |

## 2. A round

~~~
triage -> take -> for each card (concurrency batches) -> spawn -> heartbeat -> verify -> record
~~~

The round ends when every taken card has been recorded. --once exits after one round;
--watch repeats with backoff (1s doubling to 5s while nothing is ready).

## 3. Triage

If moc status --json reports a conflict with resolved=false, and --no-triage is not set,
and the conflict key is claimable:

1. hive claim conflict/<id> --agent <agent> --ttl <ttl>
2. spawn the resolver with the conflict prompt
3. hive release conflict/<id>

A conflict that somebody else holds is skipped, never queued.

## 4. Taking cards

hive-tasks ready --json --limit max(2 * concurrency, 4), filtered by --role, truncated to
--max-tasks. Cards are claimed one batch at a time; a claim that exits 2 is skipped
(another runner won it).

## 5. Prompt

The prompt carries: card id, title, role, goal, scope, acceptance, the previous failure
reason, up to five lessons for the first scope path, and the finish rules (commit, do not
call hive-tasks done). Shadow mode replaces the finish rules with the output directory.

The prompt is passed as one argv element. It is never interpolated into a shell string.

## 6. Process control

- Every agent runs in its own process group (detached).
- On timeout the group is killed with SIGKILL; the card fails with "timeout".
- On SIGINT/SIGTERM the runner kills every tracked group and exits 130/143.
- Heartbeat: every 60% of --ttl, renew the card and its leases. Cleared on settle.

## 7. Verification

1. exit code must be 0;
2. HEAD must have moved since before the spawn (an agent that does not commit fails);
3. if the card has acceptance:
   - default: extract HEAD with git archive into a temporary directory, symlink
     node_modules, run the command there;
   - --in-place: run it in the working tree.
4. success records done with --sha HEAD and --verdict pass; failure records fail with a
   tail of stderr.

Shadow mode inserts a step: the runner collects files from the temp directory and commits
them with moc commit --set, then verification continues as above.

## 8. Exit codes

| Code | Meaning |
| --- | --- |
| 0 | round finished, no card failed |
| 1 | at least one card failed, or a fatal error |
| 2 | invalid usage |
| 130 / 143 | interrupted (SIGINT / SIGTERM) |

## 9. Environment

| Variable | Used for |
| --- | --- |
| HIVE_AGENT | identity when --agent is absent |
| HIVE_TASKS_BIN | hive-tasks executable (default: the PATH name `hive-tasks`, then `npx -y -p hive-tasks hive-tasks`) |
| HIVE_BIN | hive executable (default: the PATH name `hive`, then `npx -y -p hive-consensus hive`) |
| MOC_BIN | moc executable (default: the PATH name `moc`, then `npx -y -p merge-on-commit moc`) |
| HIVE_SHADOW_DIR | set for the agent in shadow mode |
| FAKE_MODE | test fixture only |

## 10. Planning

hive-run plan --goal "..." spawns the queen role once; the queen writes a plan file
(default .hive/plan.json) and does not touch the repository. The plan is a non-empty JSON
array of card objects:

| Field | Meaning |
| --- | --- |
| key | unique id, referenced by after |
| title | one independently verifiable operation |
| role | coder / tester / reviewer / architect |
| goal | what this card changes and why |
| scope | file paths, or resource keys such as resource:port:3000 |
| after | keys of cards that must finish first; real ordering only |
| priority | ordering hint within the ready cards |
| acceptance | shell command or assertion that proves this card worked; required |

The runner validates the plan before creating anything: it must be a non-empty array,
every card needs a title and a non-empty acceptance command, and — unless the limit is
unlimited — the card count must not exceed --max-cards.

--max-cards defaults to 50. --max-cards 0 means unlimited: the planner prompt states no
fixed cap and the runner skips the length check. The plan must still be a non-empty array.

The queen is prompted for fine-grained cards: one card is one independently verifiable
operation, every card carries an executable acceptance command, each card must fit in
under 15 minutes, implicit dependencies are written in after, and one operation must not
be split into meaningless micro-steps.

Without --apply the runner prints the validated plan; with --apply it creates the cards
through `hive-tasks plan --file <planFile>`.

## 11. Non-goals

- No scheduler, no queue of its own, no daemon, no UI.
- No branches, no worktrees, no merges.
- No retry policy: a failure is recorded, the next round decides.
