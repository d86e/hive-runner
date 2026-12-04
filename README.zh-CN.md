# hive-runner

[English](README.md) · **简体中文**

[![CI](https://github.com/d86e/hive-runner/actions/workflows/ci.yml/badge.svg)](https://github.com/d86e/hive-runner/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**总得有人把智能体（agent）拉起来。hive-run 跑一轮——先解冲突、再取任务、每个任务起一个智能体、验收提交、记账——然后退出。**

除了给 `stats` 用的本地事件日志（`.hive/events.jsonl`），它自己不持有状态。任务板、路径公告、提交合并保护是三件独立的事，各自只有 CLI 和 JSON 契约；hive-run 对接你实际运行的那几个（下面三个是它开发时用的），一轮跑完就退出。一轮里唯一离不开的是任务板。

> 约 1,100 行 · 零依赖 · Node.js >= 22.19 与 git

## 一轮做什么

```
1. triage    moc status --json -> 公告 conflict/<id>（claim）-> 先解冲突
2. 取任务    hive-tasks ready --json --limit max(2 * concurrency, 4)
3. 认领      hive-tasks claim --ttl ...（任务 CAS，然后公告 scope 路径）
4. 渲染      角色契约 + goal + scope + 经验读取 + 上次失败
5. 起进程    dsh headless "<prompt>"（或 claude -p、codex exec，或 --exec 脚本）
6. 心跳      每 60% TTL 续任务认领和路径公告
7. 验收      退出码 0 -> HEAD 前进 -> 在 HEAD 快照上跑 acceptance
8. 记账      done（带 resultCommit）或 fail（带原因）
9. 清理      清心跳定时器、删影子目录；超时或中断时杀掉整个进程组
```

## 安装

```bash
npx hive-runner --help
# 或从 checkout 直接跑（无需构建）
node bin/hive-run.js --once --agent worker-1
```

不需要填绝对二进制路径。runner 按 PATH 名查找三个 Hive CLI，找不到时自动用 `npx`
从已发布包重试（`hive-tasks`、`hive-consensus`、`merge-on-commit`）；智能体由
`--adapter dsh|claude|codex` 决定（PATH，其次 `npx @deepseek-ai/dsh`、
`@anthropic-ai/claude-code`、`@openai/codex`）或由 `--exec` 指定。只有需要固定某个
checkout 时才设 `HIVE_TASKS_BIN` / `HIVE_BIN` / `MOC_BIN`；显式路径按原样使用，不会被 npx 替换。
首次 npx 回退需要联网填充缓存——离线机器请全局安装这些 CLI。

## 60 秒体验

```bash
# 一个装了 hive-tasks 的仓库，里面有一个任务
hive-tasks add --title "auth 改成对象入参" --scope src/auth.ts --acceptance "npm test -- auth"
# auth-takes-an-object-a117  [pending]  auth 改成对象入参

hive-run --once --agent worker-1 --adapter claude
# [done] auth-takes-an-object-a117

hive-tasks show auth-takes-an-object-a117
# auth-takes-an-object-a117  [done]  auth 改成对象入参
#   role: worker   owner: -   attempt: 1
#   scope: src/auth.ts
```

## 参数

| 参数 | 含义 |
| --- | --- |
| --once / --watch | 跑一轮（默认），或带退避持续跑（没有任务完成时从 1 秒起、每次翻倍、上限 5 秒） |
| --concurrency N | 同时最多跑几个智能体（默认 3） |
| --max-tasks N | 一轮最多处理几个任务 |
| --role R | 只取这个角色的任务 |
| --agent NAME | 认领和事件用的身份（默认取 HIVE_AGENT） |
| --timeout 15m | 单个智能体的硬超时（超时杀掉整个进程组），也作为验收命令的超时上限 |
| --ttl 5m | 任务认领与路径公告的 TTL；心跳按 60% 续期 |
| --adapter dsh\|claude\|codex | 怎么起智能体；先找 PATH 名，再用对应 npm 包走 npx |
| --exec PATH | 用任意可执行文件，prompt 作为单个 argv 传入；可以是 PATH 名或绝对路径，不会被 npx 替换 |
| --shadow | 智能体写临时目录，runner 通过 moc commit --set 提交这些文件 |
| --in-place | 验收在当前工作区跑，而不是 HEAD 快照 |
| --no-triage | 跳过冲突处理 |
| --dry-run | 只渲染 prompt，不起智能体；渲染前做的认领留到 TTL 过期 |
| --roles .hive/roles.yaml | 角色 → 适配器/模型/契约文件 |
| --budget 200k | 本轮用掉这么多 token 后不再取新任务 |
| --max-attempts 2 | 任务尝试次数达到上限时以 "attempt limit reached" 为理由 fail；0 表示关闭该上限 |
| --json | 轮次结果和 stats 用 JSON 输出 |
| stats [--since 24h] [--json] | 聚合 `.hive/events.jsonl` |
| plan --goal "..." [--file .hive/plan.json] [--max-cards 50] [--apply] | 启动女王、校验计划、创建任务（--max-cards 0 = 不限任务数） |

## 为什么不用 worktree

worktree 解决的是**合并正确性**，那是 merge-on-commit 的活。runner 坚持一份 checkout：任务认领在任务板上走 CAS，一个任务只会被一个 runner 领到；路径公告让并发写入的重叠可见，真撞上了 moc 会合；验收跑在 HEAD 快照上（git archive + node_modules 软链），所以测试看不到其他智能体写了一半的代码。

## 谁提交

**智能体提交。** runner 从不写代码、从不合并；它只检查 HEAD 有没有前进、验收过不过。退出但没有提交 = 失败，这比任何"自称完成"都硬。

影子模式是唯一例外：智能体写临时目录，runner 是唯一提交者（走 moc commit --set）。

## 角色、预算和女王

角色映射到适配器、模型和一份契约文件：

```yaml
# .hive/roles.yaml
queen: { model: deepseek-pro }
coder: { model: deepseek-flash, prompt: .hive/roles/coder.md }
tester: { model: deepseek-flash }
```

任务提示里，角色的契约文件会插在靠近开头的位置；角色的适配器和模型覆盖命令行默认值。`queen` 角色提供规划用的适配器和模型，但规划提示是固定的——`queen` 上的 `prompt` 条目不生效。

--budget 让本轮在智能体上报的 token 达到上限后停止取任务；--max-attempts 处理一直失败的任务：尝试次数达到上限时，runner 改用 "attempt limit reached" 作为失败理由，而不是智能体自己的理由，让操作者看到终态失败。

女王是角色不是服务：hive-run plan --goal "..." 启动一个规划智能体写 plan.json，runner 先校验再创建（每个任务要有标题和可执行的验收命令，任务数不超过 --max-cards）。不加 --apply 只打印计划。

规划提示要求细粒度拆任务：一个任务 = 一个可独立验证的操作（一个函数、一个接口、一个页面元素、一个迁移、一个测试文件），任务越细越容易完成、越少失败。每个任务必须带可执行的验收命令——没有验收就没有任务；每个任务必须能在 15 分钟内做完，隐式依赖写进 after。宁可 60 个小任务也不做 6 个大任务，但绝不能把一个操作拆成无意义的微步骤。提示里还会列出最多 40 个已有任务，避免重复规划。--max-cards 默认 50；--max-cards 0 表示不限：prompt 不写固定上限，runner 也跳过任务数校验。

```bash
hive-run plan --goal "auth 改成对象入参" --file .hive/plan.json
hive-run plan --goal "..." --max-cards 0 --file .hive/plan.json --apply   # 不限任务数
hive-run stats --since 24h
```

## 限制

- 不是调度器也不是守护进程：用 cron、CI 或终端触发。
- 单 checkout：需要隔离的重测试仍应开 worktree。
- 身份由你给：--agent 或 HIVE_AGENT。
- 每次执行都有硬超时：到 --timeout 就杀掉整个进程组，任务以超时原因记为失败。
- 认领带 TTL：心跳按 --ttl 的 60% 续任务认领和路径公告；runner 若退出，它们在 TTL 后失效。路径公告只是信息，不会挡住别的写者。

## 和谁配合

hive-run 只调用三个 Hive CLI，另外只要求 Node.js >= 22.19 和 git。只要命令对上，任何实现都能替换其中一个：

| CLI | 用到的命令 |
| --- | --- |
| 任务板（[hive-tasks](https://github.com/d86e/hive-tasks)） | ready、claim、show、renew、done、fail、list、plan |
| 协调层（[hive-consensus](https://github.com/d86e/hive-consensus)） | claim、release、renew、recall |
| 提交钩子（[merge-on-commit](https://github.com/d86e/merge-on-commit)） | status、commit（仅影子模式） |

每个 CLI 的解析顺序：对应的 `HIVE_*_BIN` 环境变量，其次 PATH 名，最后
`npx -y -p <包> <命令>`。有了这个回退，即使三个 Hive CLI 从未全局安装，
`npx hive-runner --once` 也能跑起来，代价是每个缺失的 CLI 首次要下载一次。

只有任务板是必需的：每轮都要向它要 `ready` 任务，这一步失败整轮就报错退出。另外两个缺了会退化：
没有协调层，读不到经验、心跳的续期调用会静默失败；没有提交钩子，冲突处理被跳过，
影子模式也无法提交。

## 设计

- [SPEC.md](SPEC.md)：一轮的契约、退出码、环境变量和计划格式。

## 许可

MIT
