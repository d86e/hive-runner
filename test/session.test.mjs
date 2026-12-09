import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSpec } from "../src/adapter.js";
import { clearSession, readSession, writeSession } from "../src/session.js";

function tempRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hive-runner-session-"));
}

test("a card keeps one session between attempts", (t) => {
  const repo = tempRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  assert.equal(readSession(repo, "task-1"), null);
  writeSession(repo, "task-1", "session-abc");
  assert.equal(readSession(repo, "task-1"), "session-abc");
  writeSession(repo, "task/2", "session-def");
  assert.equal(readSession(repo, "task/2"), "session-def");
  clearSession(repo, "task-1");
  assert.equal(readSession(repo, "task-1"), null);
});

test("buildSpec resumes the card session and claims one on the first try", () => {
  const fresh = buildSpec({ adapter: "claude", exec: "/bin/echo", prompt: "p", session: { id: null, newId: "N" } });
  assert.deepEqual(fresh.args, ["--session-id", "N", "--output-format", "text", "p"]);
  const resume = buildSpec({ adapter: "claude", exec: "/bin/echo", prompt: "p", session: { id: "S" } });
  assert.deepEqual(resume.args, ["--resume", "S", "p"]);
  const dsh = buildSpec({ adapter: "dsh", prompt: "p", session: { id: "S" } });
  assert.deepEqual(dsh.args.slice(-4), ["headless", "--session-id", "S", "p"]);
  const codex = buildSpec({ adapter: "codex", prompt: "p", session: { id: "S" } });
  assert.deepEqual(codex.args.slice(-4), ["exec", "resume", "S", "p"]);
});
