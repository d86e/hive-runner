import assert from "node:assert/strict";
import test from "node:test";
import { addTask, FAKE, git, listTasks, makeRepo, runRunner } from "./helpers.mjs";

function run(dir, env, args = [], extra = {}) {
  return runRunner(dir, ["--exec", FAKE, "--agent", "runner-1", ...args], env, extra);
}

test("a committing agent finishes the card and records the commit", () => {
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

test("an agent that does not commit fails the card", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "lazy"], env);
  const result = run(dir, env, [], { FAKE_MODE: "nocommit" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /no commit produced/);
  assert.equal(listTasks(dir, env)[0].state, "failed");
});

test("a non-zero exit fails the card with a reason", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "boom"], env);
  const result = run(dir, env, [], { FAKE_MODE: "fail" });
  assert.equal(result.status, 1);
  const card = listTasks(dir, env)[0];
  assert.equal(card.state, "failed");
  assert.match(card.reason, /agent exited 3/);
});

test("the timeout kills the agent and fails the card", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "slow"], env);
  const started = Date.now();
  const result = run(dir, env, ["--timeout", "1s"], { FAKE_MODE: "slow" });
  assert.equal(result.status, 1);
  assert.ok(Date.now() - started < 20000, "should not wait for the sleep");
  assert.match(listTasks(dir, env)[0].reason, /timeout/);
});

test("a failing acceptance command fails the card", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "weak", "--acceptance", "false"], env);
  const result = run(dir, env);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /acceptance failed/);
  assert.equal(listTasks(dir, env)[0].state, "failed");
});

test("two cards run concurrently", () => {
  const { dir, env } = makeRepo();
  const one = addTask(dir, ["--title", "one", "--scope", "src/a.ts"], env);
  const two = addTask(dir, ["--title", "two"], env);
  const result = run(dir, env, ["--concurrency", "2"]);
  assert.equal(result.status, 0, result.stderr);
  const states = new Map(listTasks(dir, env).map((card) => [card.id, card.state]));
  assert.equal(states.get(one), "done");
  assert.equal(states.get(two), "done");
});

test("shadow mode commits the agent files through moc", () => {
  const { dir, env } = makeRepo();
  addTask(dir, ["--title", "shadow", "--scope", "src/a.ts"], env);
  const result = run(dir, env, ["--shadow"], { FAKE_MODE: "shadow" });
  assert.equal(result.status, 0, result.stderr);
  const card = listTasks(dir, env)[0];
  assert.equal(card.state, "done");
  assert.match(git(dir, ["show", "HEAD:src/a.ts"]), /shadow work/);
});
