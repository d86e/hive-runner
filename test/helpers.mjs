import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = import.meta.dirname;
export const RUNNER = path.resolve(HERE, "..", "bin", "hive-run.js");
export const FAKE = path.join(HERE, "fake-agent.sh");
const TASKS = "/Users/admin/Codes/hive-tasks/bin/hive-tasks.js";
const HIVE = "/Users/admin/Codes/hive-consensus/bin/hive.js";
const MOC = "/Users/admin/Codes/merge-on-commit/bin/moc.js";

export function git(cwd, args, options = {}) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", ...options });
  if (result.status !== 0 && !options.allowFail) throw new Error("git " + args.join(" ") + ": " + result.stderr);
  return result.stdout.trim();
}

function wrapper(dir, name, target) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, "#!/bin/sh\nexec node " + JSON.stringify(target) + ' "$@"\n');
  fs.chmodSync(file, 0o755);
  return file;
}

export function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-test-"));
  git(dir, ["init", "-q", "."]);
  git(dir, ["config", "user.email", "t@example.com"]);
  git(dir, ["config", "user.name", "T"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "a.ts"), "a\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "base"]);

  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "hr-bin-"));
  const env = {
    HIVE_TASKS_BIN: wrapper(bin, "hive-tasks", TASKS),
    HIVE_BIN: wrapper(bin, "hive", HIVE),
    MOC_BIN: wrapper(bin, "moc", MOC),
  };
  return { dir, env };
}

export function tasks(dir, args, env) {
  const result = spawnSync(process.execPath, [TASKS, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
  return { status: result.status, stdout: result.stdout || "", stderr: result.stderr || "" };
}

export function addTask(dir, args, env) {
  const result = tasks(dir, ["add", ...args], env);
  if (result.status !== 0) throw new Error("add failed: " + result.stderr);
  return result.stdout.split("\n")[0].split(/\s+/)[0];
}

export function runRunner(dir, args, env, extra = {}) {
  const result = spawnSync(process.execPath, [RUNNER, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, ...env, ...extra },
    timeout: 120000,
  });
  return { status: result.status, stdout: result.stdout || "", stderr: result.stderr || "" };
}

export function listTasks(dir, env) {
  return JSON.parse(tasks(dir, ["list", "--json"], env).stdout);
}
