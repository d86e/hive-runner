import fs from "node:fs";
import path from "node:path";

/** One continuing adapter session per card, so retries keep their context. */
export function sessionsDir(repo) {
  return path.join(repo, ".hive", "runs", "sessions");
}

function fileFor(repo, taskId) {
  const safe = String(taskId).replace(/[^A-Za-z0-9._-]/g, "_");
  return path.join(sessionsDir(repo), safe + ".json");
}

export function readSession(repo, taskId) {
  try {
    const value = JSON.parse(fs.readFileSync(fileFor(repo, taskId), "utf8"));
    if (value && typeof value.id === "string" && value.id !== "") return value.id;
  } catch {
    // first attempt: no session yet
  }
  return null;
}

export function writeSession(repo, taskId, id) {
  const file = fileFor(repo, taskId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ task: taskId, id, updatedAt: new Date().toISOString() }, null, 2) + "\n");
  return id;
}

export function clearSession(repo, taskId) {
  try { fs.unlinkSync(fileFor(repo, taskId)); } catch { /* already gone */ }
}
