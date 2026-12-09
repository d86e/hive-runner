import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  filterByPhase,
  GATE_GROUP_TAG,
  GATE_OVERALL_TAG,
  gatePhase,
  readBoard,
  reconcile,
} from "../src/supervise.js";

/** One board card; only the fields the gate cares about. */
function card(id, state, tags = []) {
  return { id, state, tags };
}

/** A board where every card is done unless overridden. */
function board(overrides = {}) {
  const list = [
    card("base-1", "done"),
    card("group-1", "done", [GATE_GROUP_TAG]),
    card("overall-1", "done", [GATE_OVERALL_TAG]),
  ];
  for (const [id, patch] of Object.entries(overrides)) {
    const entry = list.find((item) => item.id === id);
    if (entry) Object.assign(entry, patch);
  }
  return list;
}

test("gatePhase: an outstanding base card blocks every gate", () => {
  const cards = board({ "base-1": { state: "pending" }, "group-1": { state: "pending" } });
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "base");
  assert.equal(phase.base.outstanding, 1);
  assert.equal(phase.releaseReady, false);
  assert.match(phase.reason, /base card/);

  assert.deepEqual(filterByPhase(cards, phase.phase).map((item) => item.id), ["base-1"]);
  assert.deepEqual(filterByPhase(cards, "group").map((item) => item.id), ["group-1"]);
});

test("gatePhase: a failed base card is still outstanding and blocks the gate", () => {
  const cards = board({ "base-1": { state: "failed" }, "group-1": { state: "pending" } });
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "base");
  assert.equal(phase.base.failed, 1);
  assert.equal(phase.base.outstanding, 1);
  assert.deepEqual(filterByPhase(cards, phase.phase).map((item) => item.id), ["base-1"]);
  assert.deepEqual(filterByPhase(cards, "base").map((item) => item.id), ["base-1"]);
});

test("gatePhase: only group gate cards run while a group gate is open", () => {
  const cards = board({ "group-1": { state: "pending" }, "overall-1": { state: "pending" } });
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "group");
  assert.deepEqual(filterByPhase(cards, phase.phase).map((item) => item.id), ["group-1"]);
  assert.deepEqual(filterByPhase(cards, "overall").map((item) => item.id), ["overall-1"]);
});

test("gatePhase: a failed group gate blocks the overall gate", () => {
  const cards = board({ "group-1": { state: "failed" }, "overall-1": { state: "pending" } });
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "group");
  assert.equal(phase.group.failed, 1);
  assert.equal(phase.phase, "group");
  assert.deepEqual(filterByPhase(cards, phase.phase).map((item) => item.id), ["group-1"]);
});

test("gatePhase: group gates all done dispatches the overall gate", () => {
  const cards = board({ "overall-1": { state: "pending" } });
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "overall");
  assert.deepEqual(filterByPhase(cards, phase.phase).map((item) => item.id), ["overall-1"]);
});

test("gatePhase: every gate done releases the board and dispatches nothing", () => {
  const cards = board();
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "released");
  assert.equal(phase.releaseReady, true);
  assert.deepEqual(filterByPhase(cards, phase.phase), []);
});

test("gatePhase: base and group done without an overall gate is blocked on no-overall", () => {
  const cards = [card("base-1", "done"), card("group-1", "done", [GATE_GROUP_TAG])];
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "no-overall");
  assert.equal(phase.releaseReady, false);
  assert.match(phase.reason, /no overall gate card/);
  assert.deepEqual(filterByPhase(cards, phase.phase), []);
});

test("gatePhase: draft and superseded cards never gate progress", () => {
  const draft = card("draft-1", "pending");
  draft.draft = true;
  const gone = card("gone-1", "pending");
  gone.superseded = true;
  const cards = [
    card("base-1", "done"),
    draft,
    gone,
    card("group-1", "done", [GATE_GROUP_TAG]),
    card("overall-1", "done", [GATE_OVERALL_TAG]),
  ];
  const phase = gatePhase(cards);
  assert.equal(phase.phase, "released");
  assert.equal(phase.base.total, 1);
});

test("gatePhase: a non-array board has no cards and dispatches nothing", () => {
  assert.equal(gatePhase(null).phase, "no-overall");
  assert.equal(gatePhase(undefined).base.total, 0);
});

test("filterByPhase: only untagged cards run in the base phase", () => {
  const cards = [card("b", "pending"), card("g", "pending", [GATE_GROUP_TAG]), card("o", "pending", [GATE_OVERALL_TAG])];
  assert.deepEqual(filterByPhase(cards, "base").map((item) => item.id), ["b"]);
  assert.deepEqual(filterByPhase(cards, "group").map((item) => item.id), ["g"]);
  assert.deepEqual(filterByPhase(cards, "overall").map((item) => item.id), ["o"]);
  assert.deepEqual(filterByPhase(cards, "released"), []);
  assert.deepEqual(filterByPhase(null, "base"), []);
});

/** Temp directory removed when the test ends. */
function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Temp git repository: reconcile/readBoard only need a working directory. */
function tempRepo(t) {
  const dir = tempDir(t, "hr-supervise-");
  const git = spawnSync("git", ["init", "-q"], { cwd: dir, encoding: "utf8" });
  assert.equal(git.status, 0, git.stderr);
  return dir;
}

/** Run fn with the given env vars set, restoring the previous values afterwards. */
function withEnv(vars, fn) {
  const saved = new Map(Object.keys(vars).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(vars)) process.env[key] = value;
  try {
    return fn();
  } finally {
    for (const [key, previous] of saved) {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  }
}

/**
 * A fake hive-tasks binary: records its argv to HIVE_TASKS_ARGV_LOG and prints the
 * JSON in FAKE_UNSTICK_JSON / FAKE_LIST_JSON. FAKE_UNSTICK_FAIL makes unstick fail.
 */
function fakeTasks(t, dir) {
  const argvLog = path.join(dir, "argv.log");
  const script = path.join(dir, "fake-hive-tasks");
  fs.writeFileSync(script, [
    "#!/bin/sh",
    'printf "%s\\n" "$*" >> "$HIVE_TASKS_ARGV_LOG"',
    'if [ "$1" = "unstick" ]; then',
    '  if [ -n "$FAKE_UNSTICK_FAIL" ]; then echo "board write contention" >&2; exit 1; fi',
    '  printf "%s\\n" "$FAKE_UNSTICK_JSON"',
    "  exit 0",
    "fi",
    'if [ "$1" = "list" ]; then',
    '  printf "%s\\n" "$FAKE_LIST_JSON"',
    "  exit 0",
    "fi",
    "exit 2",
    "",
  ].join("\n"));
  fs.chmodSync(script, 0o755);
  return { script, argvLog };
}

test("reconcile runs unstick --json and returns the reopened ids", (t) => {
  const dir = tempRepo(t);
  const { script, argvLog } = fakeTasks(t, dir);
  const reopened = withEnv({
    HIVE_TASKS_BIN: script,
    HIVE_TASKS_ARGV_LOG: argvLog,
    FAKE_UNSTICK_JSON: JSON.stringify({ reopened: ["T-1", "T-2"] }),
  }, () => reconcile(dir));

  assert.deepEqual(reopened, ["T-1", "T-2"]);
  assert.deepEqual(fs.readFileSync(argvLog, "utf8").trim().split("\n"), ["unstick --json"]);
});

test("reconcile tolerates a failed unstick with a warning", (t) => {
  const dir = tempRepo(t);
  const { script, argvLog } = fakeTasks(t, dir);
  const warnings = [];
  const original = process.stderr.write;
  process.stderr.write = (chunk) => { warnings.push(String(chunk)); return true; };
  let reopened;
  try {
    reopened = withEnv({
      HIVE_TASKS_BIN: script,
      HIVE_TASKS_ARGV_LOG: argvLog,
      FAKE_UNSTICK_FAIL: "1",
    }, () => reconcile(dir));
  } finally {
    process.stderr.write = original;
  }

  assert.deepEqual(reopened, []);
  assert.match(warnings.join(""), /warning: hive-tasks unstick failed/);
  assert.deepEqual(fs.readFileSync(argvLog, "utf8").trim().split("\n"), ["unstick --json"]);
});

test("readBoard accepts an array and an { items } page", (t) => {
  const dir = tempRepo(t);
  const { script, argvLog } = fakeTasks(t, dir);

  const asArray = withEnv({
    HIVE_TASKS_BIN: script,
    HIVE_TASKS_ARGV_LOG: argvLog,
    FAKE_LIST_JSON: JSON.stringify([card("T-1", "pending")]),
  }, () => readBoard(dir));
  assert.deepEqual(asArray.map((item) => item.id), ["T-1"]);

  const asPage = withEnv({
    HIVE_TASKS_BIN: script,
    HIVE_TASKS_ARGV_LOG: argvLog,
    FAKE_LIST_JSON: JSON.stringify({ items: [card("T-2", "pending")], total: 1 }),
  }, () => readBoard(dir));
  assert.deepEqual(asPage.map((item) => item.id), ["T-2"]);

  assert.deepEqual(fs.readFileSync(argvLog, "utf8").trim().split("\n"), ["list --json", "list --json"]);
});
