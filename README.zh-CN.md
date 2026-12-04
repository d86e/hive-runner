# hive-runner

[English](README.md) · **简体中文**

[![CI](https://github.com/d86e/hive-runner/actions/workflows/ci.yml/badge.svg)](https://github.com/d86e/hive-runner/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**总得有人把 agent 拉起来。hive-run 跑一轮——先解冲突、再领卡、每张卡起一个 agent、验收提交、记账——然后退出。**

它自己不持有状态。任务板、路径租约、提交合并保护是三件独立的事，各自只有 CLI 和 JSON 契约；hive-run 对接你实际运行的那几个（下面三个是它开发时用的），一轮跑完就退出。

> 约 400 行 · 零依赖 · git >= 2.40

## 一轮做什么

```
1. triage    moc status --json -> 认领 conflict/<id> -> 先解冲突
2. 取卡      hive-tasks ready --limit <空位>
3. 认领      hive-tasks claim（卡片 CAS + 路径租约）
4. 渲染      角色提示 + goal + scope + recall + 上次失败
5. 起进程    dsh headless "<prompt>"（或 claude -p，或 --exec 脚本）
6. 心跳      每 60% TTL 续卡片和租约
7. 验收      退出码 0 -> HEAD 前进 -> 在 HEAD 快照上跑 acceptance
8. 记账      done（带 resultCommit）或 fail（带 stderr 摘要）
9. 清理      清定时器、杀进程组、释放剩余租约
```

## 安装

```bash
npx hive-runner --help
# 或从 checkout 直接跑（无需构建）
node bin/hive-run.js --once --agent worker-1
```

不需要填绝对二进制路径。runner 按 PATH 名查找三个 Hive CLI，找不到时自动用 `npx`
从已发布包重试（`hive-tasks`、`hive-consensus`、`merge-on-commit`）；agent 由
`--adapter dsh|claude|codex` 决定（PATH，其次 `npx @deepseek-ai/dsh`、
`@anthropic-ai/claude-code`、`@openai/codex`）或由 `--exec` 指定。只有需要固定某个
checkout 时才设 `HIVE_TASKS_BIN` / `HIVE_BIN` / `MOC_BIN`；显式路径按原样使用，不会被 npx 替换。
首次 npx 回退需要联网填充缓存——离线机器请全局安装这些 CLI。

## 60 秒体验

```bash
hive-tasks add --title "auth 改成对象入参" --scope src/auth.ts --acceptance "npm test -- auth"

hive-run --once --agent worker-1 --adapter claude
# [done] auth-takes-an-object-dea2

hive-tasks show auth-takes-an-object-dea2
#   state: done   verdict: pass   resultCommit: 4a1f2c9
```

## 参数

| 参数 | 含义 |
| --- | --- |
| --once / --watch | 跑一轮（默认）或带退避循环 |
| --concurrency N | 同时最多跑几个 agent（默认 3） |
| --max-tasks N | 一轮最多处理几张卡 |
| --role R | 只领这个角色的卡 |
| --timeout 15m | 单个 agent 的硬上限，超时杀整个进程组 |
| --ttl 5m | 认领与租约时长，按 60% 续 |
| --adapter dsh\|claude\|codex | 怎么起 agent；先找 PATH 名，再用对应 npm 包走 npx |
| --exec PATH | 用任意可执行文件，prompt 作为唯一参数；可以是 PATH 名或绝对路径，不会被 npx 替换 |
| --shadow | agent 写临时目录，runner 用 moc 提交 |
| --in-place | 验收在当前工作区跑，而不是 HEAD 快照 |
| --no-triage | 跳过冲突处理 |
| --dry-run | 只渲染 prompt，不认领 |
| --roles .hive/roles.yaml | 角色 → 适配器/模型/契约文件 |
| --budget 200k | 本轮用掉这么多 token 后不再领新卡 |
| --max-attempts 2 | 达到尝试上限时以 "attempt limit reached" 为理由 fail 该卡 |
| stats [--since 24h] | 聚合事件日志 |
| plan --goal "..." [--max-cards 50] [--apply] | 起蜂皇、校验 plan.json、创建卡片（0 = 不限张数） |

## 为什么不用 worktree

worktree 解决的是**合并正确性**，那是 merge-on-commit 的活。runner 坚持一份 checkout：租约挡住两个人碰同一个文件，真撞上了 moc 会合，验收跑在 HEAD 快照上（git archive + node_modules 软链，约 50ms），所以测试永远看不到别人写了一半的代码。

## 谁提交

**agent 提交。** runner 从不写代码、从不合并；它只检查 HEAD 有没有前进、验收过不过。退出但没有提交 = 失败，这比任何"自称完成"都硬。

影子模式是唯一例外：agent 写临时目录，runner 是唯一提交者（走 moc commit --set）。

## 角色、预算和蜂皇

角色映射到适配器、模型和一份契约文件：

```yaml
# .hive/roles.yaml
queen: { model: deepseek-pro,   prompt: .hive/roles/queen.md }
coder: { model: deepseek-flash, prompt: .hive/roles/coder.md }
tester: { model: deepseek-flash }
```

契约文件会被插到 prompt 开头。--budget 在本轮累计 token 达到上限后停止领卡；
--max-attempts 会在尝试次数达到上限时改用 "attempt limit reached" 作为失败理由，
让操作者看到终态失败，而不是一直重试同一个错误。

蜂皇是角色不是服务：hive-run plan --goal "..." 起一个 planner 写 plan.json，
runner 先校验再创建（每张卡要有标题和可执行的验收命令，张数不超过 --max-cards）。
不加 --apply 只打印计划。

planner 被要求写**细粒度卡片**：一张卡 = 一个可独立验证的操作（一个函数、一个接口、
一个页面元素、一个迁移、一个测试文件），卡越细越容易完成、越少失败。每张卡必须带
可执行的验收命令——没有验收就没有卡；每张卡必须能在 15 分钟内做完，隐式依赖写进 after。
宁可 60 张小卡也不要 6 张大卡，但绝不能把一个操作拆成无意义的微步骤。--max-cards
默认 50；--max-cards 0 表示不限：prompt 不写固定上限，runner 也跳过张数校验。

```bash
hive-run plan --goal "auth 改成对象入参" --file .hive/plan.json
hive-run plan --goal "..." --max-cards 0 --file .hive/plan.json --apply   # 不限张数
hive-run stats --since 24h
```

## 限制

- 不是调度器也不是守护进程：用 cron、CI 或终端触发。
- 单 checkout：需要隔离的重测试仍应开 worktree。
- 身份由你给：--agent 或 HIVE_AGENT。
- 租约是礼貌：runner 会续约，但挡不住绕过协议的写者。

## 和谁配合

hive-run 只调用三个 CLI。没有别的要求，只要命令对上，任何实现都能替换其中一个：

| CLI | 用到的命令 |
| --- | --- |
| 任务板（[hive-tasks](https://github.com/d86e/hive-tasks)） | ready、claim、show、renew、done、fail |
| 协调层（[hive-consensus](https://github.com/d86e/hive-consensus)） | claim、release、renew、recall |
| 提交钩子（[merge-on-commit](https://github.com/d86e/merge-on-commit)） | status、commit（仅影子模式） |

三者在“缺了会退化”的意义上都是可选的：没有任务板就没有卡可领，没有协调层就没有租约要续，没有提交钩子就跳过冲突处理。

每个 CLI 的解析顺序：对应的 `HIVE_*_BIN` 环境变量，其次 PATH 名，最后
`npx -y -p <包> <命令>`。有了这个回退，即使三个 Hive CLI 从未全局安装，
`npx hive-runner --once` 也能跑起来，代价是每个缺失的 CLI 首次要下载一次。

## 设计

- [SPEC.md](SPEC.md)：一轮的契约、退出码、环境变量。

## 许可

MIT
