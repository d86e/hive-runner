import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = import.meta.dirname;
/** Parent of this checkout; sibling checkouts usually live there. */
const SIBLINGS = path.resolve(HERE, "..", "..");
export const RUNNER = path.resolve(HERE, "..", "bin", "hive-run.js");
export const FAKE = path.join(HERE, "fake-agent.sh");

/** The executable behind one command on PATH, or null. */
function onPath(command) {
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, command);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // not in this directory
    }
  }
  return null;
}

/**
 * Resolve one sibling CLI the suite drives: explicit env override, then a
 * sibling checkout next to this repository, then the command on PATH.
 * Returns null instead of an author-specific absolute path, so the suite can
 * skip cleanly on a machine without the other repositories.
 */
function locate(envName, commands, siblingPath) {
  const override = process.env[envName];
  if (typeof override === "string" && override.trim() !== "") return path.resolve(override.trim());
  if (siblingPath !== null && fs.existsSync(siblingPath)) return siblingPath;
  for (const command of commands) {
    const hit = onPath(command);
    if (hit !== null) return hit;
  }
  return null;
}

export const CLIS = {
  tasks: locate("HIVE_RUNNER_TASKS_BIN", ["hive-tasks"], path.join(SIBLINGS, "hive-tasks", "bin", "hive-tasks.js")),
  hive: locate("HIVE_RUNNER_HIVE_BIN", ["hive-consensus"], path.join(SIBLINGS, "hive-consensus", "bin", "hive.js")),
  moc: locate("HIVE_RUNNER_MOC_BIN", ["moc", "merge-on-commit"], path.join(SIBLINGS, "merge-on-commit", "bin", "moc.js")),
};

/** Human-readable prerequisite list for the skip message (empty when complete). */
export const MISSING = Object.entries(CLIS)
  .filter(([, bin]) => bin === null)
  .map(([name]) => name);
export const SKIP_REASON = MISSING.length === 0
  ? false
  : "missing sibling CLI(s) " + MISSING.join(", ")
    + "; clone hive-tasks/hive-consensus/merge-on-commit next to this repo, put them on PATH, "
    + "or set HIVE_RUNNER_TASKS_BIN / HIVE_RUNNER_HIVE_BIN / HIVE_RUNNER_MOC_BIN";

function required(bin, name) {
  if (bin === null) throw new Error(name + " CLI is missing: " + SKIP_REASON);
  return bin;
}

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
    HIVE_TASKS_BIN: wrapper(bin, "hive-tasks", required(CLIS.tasks, "hive-tasks")),
    HIVE_BIN: wrapper(bin, "hive", required(CLIS.hive, "hive-consensus")),
    MOC_BIN: wrapper(bin, "moc", required(CLIS.moc, "merge-on-commit")),
  };
  return { dir, env };
}

export function tasks(dir, args, env) {
  const result = spawnSync(process.execPath, [required(CLIS.tasks, "hive-tasks"), ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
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
