import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { addTask, FAKE, git, listTasks, makeRepo, runRunner, SKIP_REASON, tasks } from "./helpers.mjs";

/** Skip (with the prerequisite list) when the sibling CLIs are not available. */
const testWithClis = (name, fn) => test(name, SKIP_REASON === false ? {} : { skip: SKIP_REASON }, fn);

function run(dir, env, args = [], extra = {}) {
  return runRunner(dir, ["--exec", FAKE, "--agent", "runner-1", ...args], env, extra);
}

testWithClis("a committing agent finishes the card and records the commit", () => {
  const { dir, env } = makeRepo();
  const id = addTask(dir, ["--title", "work", "--scope", "src/a.ts"], env);
  const result = run(dir, env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp("\\[done\\] " + id));

  const card = listTasks(dir, env)[0];
  assert.equal(card.state, "done");
  assert.ok(card.resultCommit, "resultCommit should be recorded");
  assert.equal(card.verdict, "pass");
});

testWithClis("an agent that does not commit fails the card", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "lazy"], env);
  const result = run(dir, env, [], { FAKE_MODE: "nocommit" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /no commit produced/);
  assert.equal(listTasks(dir, env)[0].state, "failed");
});

testWithClis("a non-zero exit fails the card with a reason", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "boom"], env);
  const result = run(dir, env, [], { FAKE_MODE: "fail" });
  assert.equal(result.status, 1);
  const card = listTasks(dir, env)[0];
  assert.equal(card.state, "failed");
  assert.match(card.reason, /agent exited 3/);
});

testWithClis("the timeout kills the agent and fails the card", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "slow"], env);
  const started = Date.now();
  const result = run(dir, env, ["--timeout", "1s"], { FAKE_MODE: "slow" });
  assert.equal(result.status, 1);
  assert.ok(Date.now() - started < 20000, "should not wait for the sleep");
  assert.match(listTasks(dir, env)[0].reason, /timeout/);
});

testWithClis("a failing acceptance command fails the card", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "weak", "--acceptance", "false"], env);
  const result = run(dir, env);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /acceptance failed/);
  assert.equal(listTasks(dir, env)[0].state, "failed");
});

testWithClis("two cards run concurrently", () => {
  const { dir, env } = makeRepo();
  const one = addTask(dir, ["--title", "one", "--scope", "src/a.ts"], env);
  const two = addTask(dir, ["--title", "two"], env);
  const result = run(dir, env, ["--concurrency", "2"]);
  assert.equal(result.status, 0, result.stderr);
  const states = new Map(listTasks(dir, env).map((card) => [card.id, card.state]));
  assert.equal(states.get(one), "done");
  assert.equal(states.get(two), "done");
});

testWithClis("shadow mode commits the agent files through moc", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "shadow", "--scope", "src/a.ts"], env);
  const result = run(dir, env, ["--shadow"], { FAKE_MODE: "shadow" });
  assert.equal(result.status, 0, result.stderr);
  const card = listTasks(dir, env)[0];
  assert.equal(card.state, "done");
  assert.match(git(dir, ["show", "HEAD:src/a.ts"]), /shadow work/);
});

testWithClis("roles.yaml picks the model and the role contract", () => {
  const { dir, env } = makeRepo();
  fs.mkdirSync(path.join(dir, ".hive", "roles"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".hive", "roles", "coder.md"), "ROLE-MARKER: keep it small\n");
  fs.writeFileSync(path.join(dir, ".hive", "roles.yaml"), [
    "coder:",
    "  model: test-model",
    "  prompt: .hive/roles/coder.md",
    "",
  ].join("\n"));
  addTask(dir, ["--title", "roled", "--role", "coder", "--scope", "src/a.ts"], env);

  const result = run(dir, env, [], { FAKE_MODE: "record" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(path.join(dir, ".fake-model"), "utf8"), /test-model/);
  assert.match(fs.readFileSync(path.join(dir, ".fake-prompt.md"), "utf8"), /ROLE-MARKER/);
});

testWithClis("the token budget stops the round", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "one"], env);
  addTask(dir, ["--title", "two"], env);
  const result = run(dir, env, ["--concurrency", "1", "--budget", "50"], { FAKE_MODE: "spend" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /budget/);
  const states = listTasks(dir, env).map((card) => card.state);
  assert.equal(states.filter((state) => state === "done").length, 1);
  assert.equal(states.filter((state) => state === "pending").length, 1);
});

testWithClis("a card at the attempt limit is failed with a terminal reason", () => {
  const { dir, env } = makeRepo();
  const id = addTask(dir, ["--title", "stuck"], env);
  run(dir, env, [], { FAKE_MODE: "fail" });
  assert.equal(listTasks(dir, env)[0].state, "failed");

  tasks(dir, ["retry", id], env);
  run(dir, env, ["--max-attempts", "2"], { FAKE_MODE: "fail" });
  const card = listTasks(dir, env).find((entry) => entry.id === id);
  assert.equal(card.state, "failed");
  assert.equal(card.reason, "attempt limit reached");
});

testWithClis("stats summarise the event log", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "counted"], env);
  run(dir, env);
  const stats = runRunner(dir, ["stats", "--json", "--agent", "r"], env);
  assert.equal(stats.status, 0, stats.stderr);
  const summary = JSON.parse(stats.stdout);
  assert.equal(summary.runs, 1);
  assert.equal(summary.done, 1);
});

testWithClis("plan requires a goal", () => {
  const { dir, env } = makeRepo();
  const result = runRunner(dir, ["plan", "--agent", "q"], env);
  assert.equal(result.status, 2);
});