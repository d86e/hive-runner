import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Running children, so a signal to the runner can clean up whole process groups. */
const children = new Set();

const NPX = process.platform === "win32" ? "npx.cmd" : "npx";

export function shQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

/** True for a command name the shell would resolve through PATH (no separator). */
function isBareName(name) {
  return !name.includes("/") && !name.includes("\\");
}

/** The executable's absolute path when it is on PATH, else null. */
export function onPath(name) {
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // not this directory
    }
  }
  return null;
}

/**
 * Resolve one program to a spawn spec: { file, args }.
 * - an explicit path (or a name containing a separator) is used as-is;
 * - a bare name is looked up on PATH;
 * - a bare name missing from PATH gets `npx -y -p <packages> <name>` when the
 *   caller knows which npm package publishes it (our own Hive CLIs/adapters);
 * - otherwise it is marked `missing` so the caller can report a clear error.
 * @param {string} name command name or path.
 * @param {string[]} [packages] npm packages that publish the command.
 * @returns {{ file: string, args: string[], viaNpx?: boolean, missing?: boolean }}
 */
export function resolveProgram(name, packages = []) {
  const text = String(name);
  if (!isBareName(text)) return { file: text, args: [] };
  const hit = onPath(text);
  if (hit !== null) return { file: hit, args: [] };
  if (packages.length > 0) {
    const prefix = ["-y"];
    for (const pkg of packages) prefix.push("-p", pkg);
    prefix.push(text);
    return { file: NPX, args: prefix, viaNpx: true, hint: "no npx on PATH; install Node.js/npm or the CLI itself" };
  }
  return { file: text, args: [], missing: true };
}

/**
 * Executable for a Hive CLI: the HIVE_*_BIN env override (used as given), else a
 * PATH lookup of the name, else the published package through npx.
 */
export function exe(name, envVar, packages = []) {
  const override = process.env[envVar];
  if (typeof override === "string" && override.trim() !== "") return { file: override.trim(), args: [] };
  return resolveProgram(name, packages);
}

/** Run a program with an argument array (no shell, no quoting). */
export function run(program, args = [], { cwd, env, timeoutMs = 120000, input } = {}) {
  const spec = typeof program === "string" ? { file: program, args: [] } : program;
  const fullArgs = [...(spec.args || []), ...args];
  const result = spawnSync(spec.file, fullArgs, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    encoding: "utf8",
    input,
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  const timedOut = result.error && result.error.code === "ETIMEDOUT";
  let stderr = result.stderr || "";
  if (result.error) {
    stderr = String(result.error.message || result.error);
    if (result.error.code === "ENOENT" && spec.hint) stderr += " (" + spec.hint + ")";
  }
  return {
    code: timedOut ? 124 : result.status,
    stdout: result.stdout || "",
    stderr,
    timedOut: Boolean(timedOut),
  };
}

/**
 * Spawn a long-running agent in its own process group. On timeout the whole group is
 * killed, so npm test, watchdogs and anything else the agent started goes with it.
 */
export function spawnLong(spec, { cwd, env, timeoutMs, onStart } = {}) {
  return new Promise((resolve) => {
    const file = spec.file;
    const args = spec.args || [];
    const child = spawn(file, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    children.add(child);

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const killGroup = () => {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, timeoutMs);

    child.stdout.on("data", (chunk) => { stdout += chunk; if (stdout.length > 200000) stdout = stdout.slice(-200000); });
    child.stderr.on("data", (chunk) => { stderr += chunk; if (stderr.length > 200000) stderr = stderr.slice(-200000); });

    if (onStart) onStart(child);

    child.on("error", (error) => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ code: 127, stdout, stderr: String(error.message || error), timedOut: false });
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ code: timedOut ? 124 : code, signal, stdout, stderr, timedOut });
    });
  });
}

/** Kill every running process group. Called on SIGINT / SIGTERM. */
export function killAll() {
  for (const child of children) {
    try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
  }
  children.clear();
}

export function installSignalHandlers() {
  const onSignal = (signal) => {
    killAll();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));
}

export function parseDuration(input, fallback) {
  if (input === undefined || input === null || input === "") return fallback;
  const match = String(input).trim().match(/^(\d+)([smh])?$/);
  if (!match) throw new Error("invalid duration: " + input);
  return Number(match[1]) * ({ s: 1000, m: 60000, h: 3600000 }[match[2]] || 1000);
}

export function tail(text, max = 300) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(-max) : clean;
}
