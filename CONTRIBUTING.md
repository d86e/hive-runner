# Contributing

## Ground rules

- Zero dependencies. Node built-ins, git, and the three sibling CLIs.
- Never build a shell string from a prompt: pass it as one argv element (or via --exec).
- Every agent runs in its own process group; a timeout or a signal kills the group.
- The runner never commits, except in shadow mode.
- Every behavior change needs a test; test/fake-agent.sh is the harness.

## Setup

~~~bash
git clone https://github.com/d86e/hive-runner
cd hive-runner
npm test
~~~

The tests drive the real sibling CLIs (hive-tasks, hive-consensus, merge-on-commit)
through wrapper scripts. They are found in this order, with no absolute path baked in:

1. `HIVE_RUNNER_TASKS_BIN`, `HIVE_RUNNER_HIVE_BIN`, `HIVE_RUNNER_MOC_BIN`;
2. a sibling checkout next to this repository (`../hive-tasks/bin/hive-tasks.js`, ...);
3. the command on `PATH`.

When one is missing the suite skips those tests with the prerequisite list instead of
failing; `npm test` stays green on a clean machine. CI clones the three repositories and
sets the three variables.

## Releasing

Publishing runs from CI with npm trusted publishing (no token, signed provenance).

1. Bump version in package.json and add a CHANGELOG entry.
2. Commit and push to main: the version change makes .github/workflows/publish.yml run
   the tests and publish that version (a v* tag, when present, is verified against
   package.json). A version that is already on npm is skipped.
3. Tag the release and push the tag when you want a release tag; a v* tag push triggers
   the same workflow and is a no-op for an already-published version. A GitHub release
   is release notes only and no longer triggers a publish.
