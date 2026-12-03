import { spawn, spawnSync } from "node:child_process";

/** Running children, so a signal to the runner can clean up whole process groups. */
const children = new Set();

export function shQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

/** Executable for a CLI: env override, else the name on PATH. Never a shell string. */
export function exe(name, envVar) {
  return process.env[envVar] || name;
}

/** Run a program with an argument array (no shell, no quoting). */
export function run(file, args = [], { cwd, env, timeoutMs = 120000, input } = {}) {
  const result = spawnSync(file, args, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    encoding: "utf8",
    input,
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  const timedOut = result.error && result.error.code === "ETIMEDOUT";
  return {
    code: timedOut ? 124 : result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || (result.error ? String(result.error.message || result.error) : ""),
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
