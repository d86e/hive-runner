# Security policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Open a private security advisory on GitHub, or email thf85@qq.com. Do not open a public
issue.

## Threat model

hive-run executes two kinds of child processes:

1. agent processes - whatever --adapter or --exec names. You choose this; it is the point
   of the tool.
2. acceptance commands - taken from task cards, i.e. from repository content. They run
   inside a HEAD snapshot by default, but they are shell commands: treat a card as code.

The runner itself performs no network access. Prompts are passed as argv elements and are
never interpolated into a shell; the only shell use is the acceptance command, which is
inherently a shell string.
