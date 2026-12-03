import fs from "node:fs";
import path from "node:path";

export function readEvents(repoTop) {
  const file = path.join(repoTop, ".hive", "events.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
}

/** "24h" / "7d" / "90m" -> milliseconds. */
export function parseSince(input, fallback) {
  if (!input) return fallback;
  const match = String(input).match(/^(\d+)([mhd])$/);
  if (!match) throw new Error("invalid --since: " + input);
  return Number(match[1]) * ({ m: 60000, h: 3600000, d: 86400000 }[match[2]]);
}

export function summarize(events, { sinceMs = 24 * 3600000, now = Date.now() } = {}) {
  const runs = events.filter((event) => event.kind === "task_run" && now - Date.parse(event.ts) <= sinceMs);
  const byState = {};
  const byRole = {};
  let duration = 0;
  let tokens = 0;
  const slowest = [];

  for (const run of runs) {
    byState[run.state] = (byState[run.state] || 0) + 1;
    if (run.role) byRole[run.role] = (byRole[run.role] || 0) + 1;
    duration += run.durationMs || 0;
    tokens += run.tokens || 0;
    slowest.push({ task: run.task, durationMs: run.durationMs || 0, state: run.state });
  }
  slowest.sort((a, b) => b.durationMs - a.durationMs);

  const done = byState.done || 0;
  const failed = byState.failed || 0;
  const triage = events.filter((event) => event.kind === "triage" && now - Date.parse(event.ts) <= sinceMs);

  return {
    windowMs: sinceMs,
    runs: runs.length,
    done,
    failed,
    skipped: byState.skipped || 0,
    successRate: runs.length ? Math.round((done / runs.length) * 100) : 0,
    avgDurationMs: runs.length ? Math.round(duration / runs.length) : 0,
    tokens,
    triage: triage.length,
    byRole,
    slowest: slowest.slice(0, 5),
  };
}

export function renderStats(summary) {
  const lines = [];
  const hours = Math.round(summary.windowMs / 3600000);
  lines.push("window: last " + hours + "h");
  lines.push("runs: " + summary.runs + "   done: " + summary.done + "   failed: " + summary.failed + "   skipped: " + summary.skipped);
  lines.push("success rate: " + summary.successRate + "%   avg duration: " + Math.round(summary.avgDurationMs / 1000) + "s   tokens: " + summary.tokens);
  if (summary.triage) lines.push("conflicts triaged: " + summary.triage);
  const roles = Object.entries(summary.byRole);
  if (roles.length) lines.push("by role: " + roles.map(([role, count]) => role + " " + count).join(", "));
  if (summary.slowest.length) {
    lines.push("slowest:");
    for (const item of summary.slowest) lines.push("  " + item.task + "  " + Math.round(item.durationMs / 1000) + "s  " + item.state);
  }
  return lines.join("\n");
}
