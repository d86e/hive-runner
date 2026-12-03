import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exe, installSignalHandlers, parseDuration, run, spawnLong, tail } from "./util.js";
import { renderConflictPrompt, renderTaskPrompt } from "./prompt.js";
import { buildSpec } from "./adapter.js";
import { changedSince, headSha, verifyInPlace, verifySnapshot } from "./verify.js";

const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const USAGE = [
  "hive-runner " + VERSION,
  "",
  "USAGE",
  "  hive-run [--once] [--concurrency N] [--max-tasks N] [--role R]",
  "           [--timeout 15m] [--ttl 5m] [--agent NAME]",
  "           [--adapter dsh|claude|codex] [--exec PATH]",
  "           [--shadow] [--in-place] [--no-triage] [--dry-run] [--json]",
  "",
  "  --once        run one round and exit (default)",
  "  --watch       keep taking rounds; back off when nothing is ready",
  "  --concurrency how many agents may run at once (default 3)",
  "  --max-tasks   stop after this many cards in one round",
  "  --role        only take cards with this role",
  "  --timeout     hard limit per agent (default 15m)",
  "  --ttl         claim/lease time, renewed at 60% (default 5m)",
  "  --exec        run this executable with the prompt as its only argument",
  "  --shadow      agents write to a temp directory; the runner commits with moc",
  "  --in-place    run acceptance in the working tree instead of a HEAD snapshot",
  "  --no-triage   do not resolve recorded conflicts first",
  "  --dry-run     render prompts, claim nothing",
  "",
  "ENVIRONMENT",
  "  HIVE_AGENT, HIVE_TASKS_BIN, HIVE_BIN, MOC_BIN",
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

function parse(argv) {
  const options = {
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
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--watch") options.watch = true;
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
  if (!task.scope || task.scope.length === 0) return [];
  const result = run(exe("hive", "HIVE_BIN"), ["recall", task.scope[0], "--json"], { cwd: repoPath });
  if (result.code !== 0) return [];
  try {
    return JSON.parse(result.stdout || "[]").map((item) => item.text).filter(Boolean);
  } catch {
    return [];
  }
}

function startHeartbeat(task, options, repoPath) {
  const interval = Math.max(1000, Math.round(options.ttlMs * 0.6));
  const ttl = Math.round(options.ttlMs / 1000) + "s";
  const timer = setInterval(() => {
    run(exe("hive-tasks", "HIVE_TASKS_BIN"), ["renew", task.id, "--agent", options.agent, "--ttl", ttl], { cwd: repoPath });
    if (task.scope && task.scope.length > 0) {
      run(exe("hive", "HIVE_BIN"), ["renew", ...task.scope, "--ttl", ttl], { cwd: repoPath });
    }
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
  const status = run(exe("moc", "MOC_BIN"), ["status", "--json"], { cwd: repoPath });
  if (status.code !== 0) return null;
  let conflicts = [];
  try { conflicts = JSON.parse(status.stdout || "[]"); } catch { return null; }
  const open = conflicts.filter((conflict) => !conflict.resolved);
  if (open.length === 0) return null;

  const conflict = open[0];
  const key = "conflict/" + conflict.id;
  const claim = run(exe("hive", "HIVE_BIN"), ["claim", key, "--agent", agent, "--ttl", Math.round(options.ttlMs / 1000) + "s"], { cwd: repoPath });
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
  run(exe("hive", "HIVE_BIN"), ["release", key], { cwd: repoPath });
  appendEvent(repoPath, { actor: agent, kind: "triage", conflict: conflict.id, exit: result.code, durationMs: Date.now() - started });
  return { id: conflict.id, code: result.code, timedOut: result.timedOut };
}

async function workOne(task, options, repoPath, agent) {
  const started = Date.now();
  const claim = run(exe("hive-tasks", "HIVE_TASKS_BIN"), ["claim", task.id, "--agent", agent, "--ttl", Math.round(options.ttlMs / 1000) + "s"], { cwd: repoPath });
  if (claim.code !== 0) return { id: task.id, state: "skipped", reason: tail(claim.stderr) };

  const detail = run(exe("hive-tasks", "HIVE_TASKS_BIN"), ["show", task.id, "--json"], { cwd: repoPath });
  let card = task;
  try { card = JSON.parse(detail.stdout || "null") || task; } catch { /* use the ready snapshot */ }

  const lessons = recallFor(repoPath, card);
  const shadowDir = options.shadow ? fs.mkdtempSync(path.join(os.tmpdir(), "hive-shadow-")) : null;
  const prompt = renderTaskPrompt({ task: card, lessons, reason: card.reason || "", agent, shadowDir, repoTop: repoPath });

  if (options.dryRun) {
    process.stdout.write("\n--- " + task.id + " ---\n" + prompt + "\n");
    if (shadowDir) fs.rmSync(shadowDir, { recursive: true, force: true });
    return { id: task.id, state: "dry-run" };
  }

  const before = headSha({ top: repoPath });
  const heartbeat = startHeartbeat(card, options, repoPath);
  const result = await spawnLong(buildSpec({ adapter: options.adapter, exec: options.exec, prompt }), {
    cwd: repoPath,
    env: { HIVE_AGENT: agent, ...(shadowDir ? { HIVE_SHADOW_DIR: shadowDir } : {}) },
    timeoutMs: options.timeoutMs,
  });
  clearInterval(heartbeat);

  const finish = (state, reason) => {
    const head = headSha({ top: repoPath }) || "";
    const record = state === "done"
      ? run(exe("hive-tasks", "HIVE_TASKS_BIN"), ["done", card.id, "--sha", head, "--verdict", "pass"], { cwd: repoPath })
      : run(exe("hive-tasks", "HIVE_TASKS_BIN"), ["fail", card.id, "--reason", tail(reason || "unknown")], { cwd: repoPath });
    if (shadowDir) fs.rmSync(shadowDir, { recursive: true, force: true });
    appendEvent(repoPath, { actor: agent, kind: "task_run", task: card.id, role: card.role, exit: result.code, durationMs: Date.now() - started, state });
    return { id: card.id, state, reason, exit: result.code, durationMs: Date.now() - started, recorded: record.code === 0 };
  };

  if (result.timedOut) return finish("failed", "timeout after " + Math.round(options.timeoutMs / 1000) + "s");
  if (result.code !== 0) return finish("failed", "agent exited " + result.code + ": " + tail(result.stderr));

  if (shadowDir) {
    const files = collectShadowFiles(shadowDir);
    if (files.length > 0) {
      const args = ["commit", "-m", "task " + card.id + ": " + card.title];
      for (const file of files) {
        args.push("--set", path.relative(shadowDir, file).split(path.sep).join("/") + "=" + file);
      }
      const committed = run(exe("moc", "MOC_BIN"), args, { cwd: repoPath });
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

async function round(options, repoPath, agent) {
  const results = [];
  if (options.triage) {
    const triaged = await triage(options, repoPath, agent);
    if (triaged) {
      const state = triaged.skipped ? "skipped" : triaged.dryRun ? "dry-run" : triaged.code === 0 ? "done" : "failed";
      results.push({ id: "conflict:" + triaged.id, state });
    }
  }

  const ready = run(exe("hive-tasks", "HIVE_TASKS_BIN"), ["ready", "--json", "--limit", String(Math.max(options.concurrency * 2, 4))], { cwd: repoPath });
  if (ready.code !== 0) fail("hive-tasks ready failed: " + tail(ready.stderr));

  let tasks = [];
  try { tasks = JSON.parse(ready.stdout || "[]"); } catch { tasks = []; }
  if (options.role) tasks = tasks.filter((task) => task.role === options.role);
  tasks = tasks.slice(0, options.maxTasks);

  for (let i = 0; i < tasks.length; i += options.concurrency) {
    const batch = tasks.slice(i, i + options.concurrency);
    results.push(...await Promise.all(batch.map((task) => workOne(task, options, repoPath, agent))));
  }
  return results;
}

export async function main(argv) {
  installSignalHandlers();
  const options = parse(argv);
  const agent = identity(options);
  const repoPath = repoTop(process.cwd());

  let backoff = 1000;
  for (;;) {
    const results = await round(options, repoPath, agent);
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
