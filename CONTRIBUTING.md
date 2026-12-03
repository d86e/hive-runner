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

The tests use the sibling checkouts under ~/Codes (hive-tasks, hive-consensus,
merge-on-commit) through wrapper scripts. Point test/helpers.mjs at your own paths.

## Releasing

Publishing runs from CI with npm trusted publishing (no token, signed provenance).

1. Bump version in package.json and add a CHANGELOG entry.
2. Commit, tag and push.
3. Create a GitHub release; .github/workflows/publish.yml verifies the tag and publishes.
