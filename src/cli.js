import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exe, installSignalHandlers, parseDuration, run, spawnLong, tail } from "./util.js";
import { renderConflictPrompt, renderPlannerPrompt, renderTaskPrompt } from "./prompt.js";
import { randomUUID } from "node:crypto";
import { buildSpec } from "./adapter.js";
import { readSession, writeSession } from "./session.js";
import { changedSince, headSha, verifyInPlace, verifySnapshot } from "./verify.js";
import { loadRoles, readRolePrompt, roleConfig } from "./config.js";
import { extractUsage, parseBudget } from "./usage.js";
import { parseSince, readEvents, renderStats, summarize } from "./stats.js";
import { DEFAULT_MAX_CARDS, parseMaxCards, validatePlan } from "./plan.js";
import { filterByPhase, gatePhase, readBoard, reconcile } from "./supervise.js";

const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const USAGE = [
  "hive-runner " + VERSION,
  "",
  "USAGE",
  "  hive-run [--once] [--concurrency N] [--max-tasks N] [--role R]",
  "           [--roles .hive/roles.yaml] [--budget 200k] [--max-attempts 2]",
  "           [--timeout 15m] [--ttl 5m] [--agent NAME]",
  "           [--adapter dsh|claude|codex] [--exec PATH]",
  "           [--shadow] [--in-place] [--no-triage] [--dry-run] [--json]",
  "  hive-run stats [--since 24h] [--json]",
  "  hive-run plan --goal \"...\" [--file plan.json] [--max-cards 50] [--apply]",
  "  hive-run supervise [--once] [--concurrency N] [--role R] [--json]",
  "",
  "  --roles         role -> adapter/model/prompt map (default .hive/roles.yaml)",
  "  --budget        token budget for the round; stop taking cards when reached",
  "  --max-attempts  fail a card once attempt reaches this many tries",
  "  --once          one round and exit (default)",
  "  --watch         keep taking rounds; back off when nothing is ready",
  "  --concurrency   how many agents may run at once (default 3)",
  "  --timeout       hard limit per agent (default 15m); the process group is killed",
  "  --shadow        agents write to a temp directory; the runner commits with moc",
  "  --in-place      run acceptance in the working tree instead of a HEAD snapshot",
  "  --file          plan file the queen writes (default .hive/plan.json)",
  "  --max-cards     most cards a plan may create (default 50; 0 = unlimited)",
  "  --apply         create the plan's cards instead of only printing them",
  "  supervise       reconcile expired claims, then run one gate-aware round",
  "",
  "ENVIRONMENT",
  "  HIVE_AGENT, HIVE_TASKS_BIN, HIVE_BIN, MOC_BIN, HIVE_MODEL",
  "  The three Hive CLIs default to their PATH names; a name missing from PATH is",
  "  retried through npx (-y -p hive-tasks / -p hive-consensus / -p merge-on-commit).",
  "  The dsh/claude/codex adapters default to PATH, then npx (@deepseek-ai/dsh,",
  "  @anthropic-ai/claude-code, @openai/codex); --exec never guesses a package."
].join("\n");

function fail(message, code = 1) {
  process.stderr.write("hive-run: " + message + "\n");
  process.exit(code);
}

function value(argv, index, flag) {
  const next = argv[index + 1];
  if (next === undefined) fail(flag + " needs a value", 2);
  return next;
}

export function parse(argv) {
  const options = {
    command: "run",
    watch: false,
    concurrency: 3,
    maxTasks: Infinity,
    role: null,
    timeoutMs: 15 * 60 * 1000,
    ttlMs: 5 * 60 * 1000,
    agent: process.env.HIVE_AGENT || null,
    adapter: "dsh",
    exec: null,
    shadow: false,
    inPlace: false,
    triage: true,
    dryRun: false,
    json: false,
    rolesPath: ".hive/roles.yaml",
    budget: Infinity,
    maxAttempts: 2,
    goal: null,
    planFile: ".hive/plan.json",
    apply: false,
    maxCards: DEFAULT_MAX_CARDS,
    sinceMs: 24 * 60 * 60 * 1000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "stats") options.command = "stats";
    else if (arg === "plan") options.command = "plan";
    else if (arg === "supervise") options.command = "supervise";
    else if (arg === "--watch") options.watch = true;
    else if (arg === "--once") options.watch = false;
    else if (arg === "--concurrency") options.concurrency = Number(value(argv, i++, arg));
    else if (arg === "--max-tasks") options.maxTasks = Number(value(argv, i++, arg));
    else if (arg === "--role") options.role = value(argv, i++, arg);
    else if (arg === "--timeout") options.timeoutMs = parseDuration(value(argv, i++, arg), options.timeoutMs);
    else if (arg === "--ttl") options.ttlMs = parseDuration(value(argv, i++, arg), options.ttlMs);
    else if (arg === "--agent") options.agent = value(argv, i++, arg);
    else if (arg === "--adapter") options.adapter = value(argv, i++, arg);
    else if (arg === "--exec") options.exec = value(argv, i++, arg);
    else if (arg === "--shadow") options.shadow = true;
    else if (arg === "--in-place") options.inPlace = true;
    else if (arg === "--no-triage") options.triage = false;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--roles") options.rolesPath = value(argv, i++, arg);
    else if (arg === "--budget") options.budget = parseBudget(value(argv, i++, arg), Infinity);
    else if (arg === "--max-attempts") options.maxAttempts = Number(value(argv, i++, arg));
    else if (arg === "--goal") options.goal = value(argv, i++, arg);
    else if (arg === "--file" || arg === "--plan-file") options.planFile = value(argv, i++, arg);
    else if (arg === "--apply") options.apply = true;
    else if (arg === "--max-cards") {
      try { options.maxCards = parseMaxCards(value(argv, i++, arg)); }
      catch (error) { fail(error.message, 2); }
    }
    else if (arg === "--since") options.sinceMs = parseSince(value(argv, i++, arg), options.sinceMs);
    else if (arg === "-h" || arg === "--help") { process.stdout.write(USAGE + "\n"); process.exit(0); }
    else if (arg === "-V" || arg === "--version") { process.stdout.write(VERSION + "\n"); process.exit(0); }
    else fail("unknown option: " + arg, 2);
  }
  if (!Number.isFinite(options.concurrency) || options.concurrency < 1) fail("--concurrency must be >= 1", 2);
  return options;
}

function repoTop(cwd) {
  const result = run("git", ["rev-parse", "--show-toplevel"], { cwd });
  if (result.code !== 0) fail("not inside a git repository", 2);
  return result.stdout.trim();
}

function identity(options) {
  if (!options.agent) fail("an identity is required (--agent or HIVE_AGENT)", 2);
  return options.agent;
}

function appendEvent(repoPath, event) {
  try {
    const dir = path.join(repoPath, ".hive");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...event }) + "\n");
  } catch {
    // telemetry must never break a run
  }
}

function recallFor(repoPath, task) {
  const first = (task.scope || []).find((entry) => !entry.startsWith("resource:"));
  if (!first) return [];
  const result = run(exe("hive", "HIVE_BIN", ["hive-consensus"]), ["recall", first, "--json"], { cwd: repoPath });
  if (result.code !== 0) return [];
  try { return JSON.parse(result.stdout || "[]").map((item) => item.text).filter(Boolean); } catch { return []; }
}

function startHeartbeat(task, options, repoPath) {
  const interval = Math.max(1000, Math.round(options.ttlMs * 0.6));
  const ttl = Math.round(options.ttlMs / 1000) + "s";
  const timer = setInterval(() => {
    run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["renew", task.id, "--agent", options.agent, "--ttl", ttl], { cwd: repoPath });
    if (task.scope && task.scope.length > 0) run(exe("hive", "HIVE_BIN", ["hive-consensus"]), ["renew", ...task.scope, "--ttl", ttl], { cwd: repoPath });
  }, interval);
  timer.unref();
  return timer;
}

function collectShadowFiles(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else files.push(abs);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return files;
}

async function triage(options, repoPath, agent) {
  const status = run(exe("moc", "MOC_BIN", ["merge-on-commit"]), ["status", "--json"], { cwd: repoPath });
  if (status.code !== 0) return null;
  let conflicts = [];
  try { conflicts = JSON.parse(status.stdout || "[]"); } catch { return null; }
  const open = conflicts.filter((conflict) => !conflict.resolved);
  if (open.length === 0) return null;

  const conflict = open[0];
  const key = "conflict/" + conflict.id;
  const claim = run(exe("hive", "HIVE_BIN", ["hive-consensus"]), ["claim", key, "--agent", agent, "--ttl", Math.round(options.ttlMs / 1000) + "s"], { cwd: repoPath });
  if (claim.code !== 0) return { id: conflict.id, skipped: true };

  const prompt = renderConflictPrompt({ id: conflict.id, paths: conflict.paths, agent });
  if (options.dryRun) {
    process.stdout.write("\n--- conflict " + conflict.id + " ---\n" + prompt + "\n");
    return { id: conflict.id, dryRun: true };
  }

  const started = Date.now();
  const result = await spawnLong(buildSpec({ adapter: options.adapter, exec: options.exec, prompt }), {
    cwd: repoPath,
    env: { HIVE_AGENT: agent },
    timeoutMs: options.timeoutMs,
  });
  run(exe("hive", "HIVE_BIN", ["hive-consensus"]), ["release", key], { cwd: repoPath });
  appendEvent(repoPath, { actor: agent, kind: "triage", conflict: conflict.id, exit: result.code, durationMs: Date.now() - started });
  return { id: conflict.id, code: result.code, timedOut: result.timedOut };
}

async function workOne(task, options, repoPath, agent, roles, budgetState) {
  const started = Date.now();
  const claim = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["claim", task.id, "--agent", agent, "--ttl", Math.round(options.ttlMs / 1000) + "s"], { cwd: repoPath });
  if (claim.code !== 0) return { id: task.id, state: "skipped", reason: tail(claim.stderr) };

  const detail = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["show", task.id, "--json"], { cwd: repoPath });
  let card = task;
  try { card = JSON.parse(detail.stdout || "null") || task; } catch { /* use the ready snapshot */ }

  const config = roleConfig(roles, card.role);
  const adapter = config.adapter || options.adapter;
  const roleContract = readRolePrompt(repoPath, config.prompt);
  const lessons = recallFor(repoPath, card);
  const shadowDir = options.shadow ? fs.mkdtempSync(path.join(os.tmpdir(), "hive-shadow-")) : null;
  const prompt = renderTaskPrompt({ task: card, lessons, reason: card.reason || "", agent, shadowDir, repoTop: repoPath, roleContract });

  if (options.dryRun) {
    process.stdout.write("\n--- " + task.id + " (" + card.role + ") ---\n" + prompt + "\n");
    if (shadowDir) fs.rmSync(shadowDir, { recursive: true, force: true });
    return { id: task.id, state: "dry-run" };
  }

  // Keep one session per card: a retry or a reopened card continues the same
  // conversation instead of starting from scratch.
  const previousSession = readSession(repoPath, card.id);
  const newSessionId = adapter === "claude" && !previousSession ? randomUUID() : null;
  const spec = buildSpec({
    adapter,
    exec: options.exec,
    prompt,
    model: config.model,
    args: config.args,
    session: { id: previousSession, newId: newSessionId },
  });
  if (newSessionId) writeSession(repoPath, card.id, newSessionId);
  const before = headSha({ top: repoPath });
  const heartbeat = startHeartbeat(card, options, repoPath);
  const result = await spawnLong(spec, {
    cwd: repoPath,
    env: { HIVE_AGENT: agent, ...spec.env, ...(shadowDir ? { HIVE_SHADOW_DIR: shadowDir } : {}) },
    timeoutMs: options.timeoutMs,
  });
  clearInterval(heartbeat);

  const tokens = extractUsage(result.stdout);
  budgetState.tokens += tokens;

  const finish = (state, reason) => {
    const head = headSha({ top: repoPath }) || "";
    let recorded;
    if (state === "done") {
      recorded = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["done", card.id, "--sha", head, "--verdict", "pass"], { cwd: repoPath });
    } else if (options.maxAttempts > 0 && (card.attempt || 0) >= options.maxAttempts) {
      recorded = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["fail", card.id, "--reason", "attempt limit reached"], { cwd: repoPath });
    } else {
      recorded = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["fail", card.id, "--reason", tail(reason || "unknown")], { cwd: repoPath });
    }
    if (shadowDir) fs.rmSync(shadowDir, { recursive: true, force: true });
    appendEvent(repoPath, { actor: agent, kind: "task_run", task: card.id, role: card.role, exit: result.code, durationMs: Date.now() - started, state, tokens });
    return { id: card.id, state, reason, exit: result.code, durationMs: Date.now() - started, tokens, recorded: recorded.code === 0 };
  };

  if (result.timedOut) return finish("failed", "timeout after " + Math.round(options.timeoutMs / 1000) + "s");
  if (result.code !== 0) return finish("failed", "agent exited " + result.code + ": " + tail(result.stderr));

  if (shadowDir) {
    const files = collectShadowFiles(shadowDir);
    if (files.length > 0) {
      const args = ["commit", "-m", "task " + card.id + ": " + card.title];
      for (const file of files) args.push("--set", path.relative(shadowDir, file).split(path.sep).join("/") + "=" + file);
      const committed = run(exe("moc", "MOC_BIN", ["merge-on-commit"]), args, { cwd: repoPath });
      if (committed.code !== 0) return finish("failed", "moc commit failed: " + tail(committed.stderr));
    }
  }

  if (!changedSince({ top: repoPath }, before)) return finish("failed", "no commit produced");

  const sha = headSha({ top: repoPath });
  if (card.acceptance) {
    const verified = options.inPlace
      ? verifyInPlace({ repo: { top: repoPath }, command: card.acceptance, timeoutMs: options.timeoutMs })
      : verifySnapshot({ repo: { top: repoPath }, sha, command: card.acceptance, timeoutMs: options.timeoutMs });
    if (!verified.ok) return finish("failed", "acceptance failed: " + tail(verified.stderr || verified.stdout));
  }

  return finish("done", null);
}

function listCards(repoPath) {
  const result = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["list", "--json"], { cwd: repoPath });
  if (result.code !== 0) return [];
  try { return JSON.parse(result.stdout || "[]"); } catch { return []; }
}

async function round(options, repoPath, agent, roles, budgetState) {
  const results = [];
  if (options.triage) {
    const triaged = await triage(options, repoPath, agent);
    if (triaged) results.push({ id: "conflict:" + triaged.id, state: triaged.skipped ? "skipped" : triaged.dryRun ? "dry-run" : triaged.code === 0 ? "done" : "failed" });
  }

  const readyLimit = options.readyLimit || Math.max(options.concurrency * 2, 4);
  const ready = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["ready", "--json", "--limit", String(readyLimit)], { cwd: repoPath });
  if (ready.code !== 0) fail("hive-tasks ready failed: " + tail(ready.stderr));

  let tasks = [];
  try { tasks = JSON.parse(ready.stdout || "[]"); } catch { tasks = []; }
  if (options.role) tasks = tasks.filter((task) => task.role === options.role);
  if (options.taskFilter) tasks = tasks.filter((task) => options.taskFilter(task));
  tasks = tasks.slice(0, options.maxTasks);

  for (let i = 0; i < tasks.length; i += options.concurrency) {
    if (budgetState.tokens >= options.budget) {
      results.push({ id: "budget", state: "stopped", reason: "token budget reached (" + budgetState.tokens + ")" });
      break;
    }
    const batch = tasks.slice(i, i + options.concurrency);
    results.push(...await Promise.all(batch.map((task) => workOne(task, options, repoPath, agent, roles, budgetState))));
  }
  return results;
}

/** Results that belong to a card, not to the triage or the budget marker. */
function isCardResult(item) {
  return item.id !== "budget" && !String(item.id).startsWith("conflict:");
}

async function commandSupervise(options, repoPath, agent, roles) {
  const reconciled = reconcile(repoPath);
  const board = readBoard(repoPath);
  const gate = gatePhase(board);

  // Reuse the ordinary round loop; only the phase-allowed cards reach the agents.
  options.triage = gate.phase === "base";
  options.readyLimit = 1000;
  options.taskFilter = (card) => filterByPhase([card], gate.phase).length > 0;

  const results = await round(options, repoPath, agent, roles, { tokens: 0 });
  const dispatched = results.filter(isCardResult);
  const done = dispatched.filter((item) => item.state === "done").length;
  const failed = dispatched.filter((item) => item.state === "failed").length;

  if (options.json) {
    process.stdout.write(JSON.stringify({ reconciled, phase: gate.phase, dispatched: dispatched.length, done, failed }, null, 2) + "\n");
  } else {
    if (reconciled.length > 0) process.stdout.write("reconciled " + reconciled.length + " claim(s): " + reconciled.join(" ") + "\n");
    process.stdout.write("phase " + gate.phase + " — " + gate.reason + "\n");
    for (const item of results) process.stdout.write("[" + item.state + "] " + item.id + (item.reason ? " — " + item.reason : "") + "\n");
    process.stdout.write(results.length === 0 ? "Nothing ready.\n" : results.length + " result(s) this round.\n");
  }
  process.exit(failed > 0 ? 1 : 0);
}

function commandStats(options, repoPath) {
  const events = readEvents(repoPath);
  const summary = summarize(events, { sinceMs: options.sinceMs });
  if (options.json) process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  else process.stdout.write(renderStats(summary) + "\n");
}

async function commandPlan(options, repoPath, agent, roles) {
  if (!options.goal) fail("plan needs --goal", 2);
  const cards = listCards(repoPath);
  const planFile = path.resolve(repoPath, options.planFile);
  const prompt = renderPlannerPrompt({ goal: options.goal, maxCards: options.maxCards, repoTop: repoPath, cards, planFile });
  const config = roleConfig(roles, "queen");
  const spec = buildSpec({ adapter: config.adapter || options.adapter, exec: options.exec, prompt, model: config.model, args: config.args });

  if (options.dryRun) {
    process.stdout.write(prompt + "\n");
    return;
  }

  const result = await spawnLong(spec, { cwd: repoPath, env: { HIVE_AGENT: agent, ...spec.env }, timeoutMs: options.timeoutMs });
  if (result.code !== 0) fail("planner exited " + result.code + ": " + tail(result.stderr));

  if (!fs.existsSync(planFile)) fail("planner did not write " + options.planFile);
  let plan;
  try { plan = JSON.parse(fs.readFileSync(planFile, "utf8")); } catch { fail("plan file is not valid JSON"); }
  const problem = validatePlan(plan, options.maxCards);
  if (problem) fail(problem);

  if (!options.apply) {
    process.stdout.write("plan has " + plan.length + " cards (dry run; add --apply to create them)\n");
    for (const entry of plan) process.stdout.write("  " + (entry.key || "-") + "  " + entry.role + "  " + entry.title + "\n");
    return;
  }

  const created = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["plan", "--file", planFile], { cwd: repoPath });
  if (created.code !== 0) fail("hive-tasks plan failed: " + tail(created.stderr));
  process.stdout.write(created.stdout);
}

export async function main(argv) {
  installSignalHandlers();
  const options = parse(argv);
  const agent = identity(options);
  const repoPath = repoTop(process.cwd());
  const roles = loadRoles(repoPath, options.rolesPath);

  if (options.command === "stats") return commandStats(options, repoPath);
  if (options.command === "plan") return commandPlan(options, repoPath, agent, roles);
  if (options.command === "supervise") return commandSupervise(options, repoPath, agent, roles);

  const budgetState = { tokens: 0 };
  let backoff = 1000;
  for (;;) {
    const results = await round(options, repoPath, agent, roles, budgetState);
    if (options.json) process.stdout.write(JSON.stringify(results, null, 2) + "\n");
    else {
      for (const item of results) process.stdout.write("[" + item.state + "] " + item.id + (item.reason ? " — " + item.reason : "") + "\n");
      process.stdout.write(results.length === 0 ? "Nothing ready.\n" : results.length + " result(s) this round.\n");
    }

    const failed = results.some((item) => item.state === "failed");
    if (!options.watch) process.exit(failed ? 1 : 0);

    const worked = results.some((item) => item.state === "done" || item.state === "failed");
    if (!worked) {
      await new Promise((resolve) => setTimeout(resolve, backoff));
      backoff = Math.min(backoff * 2, 5000);
    } else {
      backoff = 1000;
    }
  }
}
