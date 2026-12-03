import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "./util.js";

export function headSha(repo) {
  const result = run("git", ["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: repo.top });
  return result.code === 0 ? result.stdout.trim() : null;
}

export function changedSince(repo, sha) {
  return headSha(repo) !== sha;
}

/**
 * Run an acceptance command against a snapshot of one commit.
 * git archive gives a clean tree without .git; node_modules is symlinked so builds can run.
 */
export function verifySnapshot({ repo, sha, command, timeoutMs }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-run-"));
  const archive = path.join(dir, "..", path.basename(dir) + ".tar");
  try {
    const packed = run("git", ["archive", "--format=tar", "-o", archive, sha], { cwd: repo.top });
    if (packed.code !== 0) return { ok: false, stdout: "", stderr: "git archive failed: " + packed.stderr };

    const unpacked = run("tar", ["-xf", archive, "-C", dir], { cwd: repo.top });
    if (unpacked.code !== 0) return { ok: false, stdout: "", stderr: "tar failed: " + unpacked.stderr };

    const modules = path.join(repo.top, "node_modules");
    if (fs.existsSync(modules)) {
      try { fs.symlinkSync(modules, path.join(dir, "node_modules"), "dir"); } catch { /* best effort */ }
    }

    const result = run("sh", ["-c", command], { cwd: dir, timeoutMs });
    return { ok: result.code === 0, stdout: result.stdout, stderr: result.stderr, timedOut: result.timedOut };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(archive, { force: true });
  }
}

/** Run an acceptance command in the working tree (escape hatch for --in-place). */
export function verifyInPlace({ repo, command, timeoutMs }) {
  const result = run("sh", ["-c", command], { cwd: repo.top, timeoutMs });
  return { ok: result.code === 0, stdout: result.stdout, stderr: result.stderr, timedOut: result.timedOut };
}
