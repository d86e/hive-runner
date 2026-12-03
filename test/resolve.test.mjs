import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildSpec } from "../src/adapter.js";
import { exe, onPath, resolveProgram, run } from "../src/util.js";

/** Run fn with a temporary PATH value. */
function withPath(value, fn) {
  const saved = process.env.PATH;
  process.env.PATH = value;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.PATH;
    else process.env.PATH = saved;
  }
}

/** A throwaway executable on disk. */
function makeBin(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-path-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, "#!/bin/sh\nexit 0\n");
  fs.chmodSync(file, 0o755);
  return { dir, file };
}

test("resolveProgram keeps an explicit path as-is", () => {
  const spec = resolveProgram("/opt/tools/hive");
  assert.equal(spec.file, "/opt/tools/hive");
  assert.deepEqual(spec.args, []);
  assert.equal(spec.missing, undefined);
  assert.equal(spec.viaNpx, undefined);
});

test("resolveProgram looks a bare name up on PATH", () => {
  const bin = makeBin("hive-test-cli");
  withPath(bin.dir, () => {
    const spec = resolveProgram("hive-test-cli");
    assert.equal(spec.file, bin.file);
    assert.equal(onPath("hive-test-cli"), bin.file);
  });
});

test("a missing bare name with a package falls back to npx", () => {
  withPath("", () => {
    const spec = resolveProgram("hive-tasks", ["hive-tasks"]);
    assert.equal(spec.file, process.platform === "win32" ? "npx.cmd" : "npx");
    assert.deepEqual(spec.args, ["-y", "-p", "hive-tasks", "hive-tasks"]);
    assert.equal(spec.viaNpx, true);
  });
});

test("a missing bare name without a package is marked missing", () => {
  withPath("", () => {
    const spec = resolveProgram("no-such-agent");
    assert.equal(spec.missing, true);
    assert.equal(spec.viaNpx, undefined);
  });
});

test("exe prefers the env override, then PATH, then npx", () => {
  const bin = makeBin("hive-env-cli");
  withPath("", () => {
    assert.equal(exe("hive-env-cli", "HIVE_RUNNER_TEST_BIN").missing, true);
    process.env.HIVE_RUNNER_TEST_BIN = "/abs/override";
    try {
      assert.equal(exe("hive-env-cli", "HIVE_RUNNER_TEST_BIN").file, "/abs/override");
    } finally {
      delete process.env.HIVE_RUNNER_TEST_BIN;
    }
  });
  withPath(bin.dir, () => assert.equal(exe("hive-env-cli", "HIVE_RUNNER_TEST_BIN").file, bin.file));
  withPath("", () => assert.equal(exe("hive-env-cli", "HIVE_RUNNER_TEST_BIN", ["@x/cli"]).file, "npx"));
});

test("buildSpec falls back to npx for the built-in adapters", () => {
  withPath("", () => {
    const dsh = buildSpec({ adapter: "dsh", prompt: "hello" });
    assert.equal(dsh.file, "npx");
    assert.deepEqual(dsh.args.slice(0, 5), ["-y", "-p", "@deepseek-ai/dsh", "dsh", "headless"]);
    assert.equal(dsh.args.at(-1), "hello");

    const claude = buildSpec({ adapter: "claude", prompt: "p", model: "m" });
    assert.deepEqual(claude.args.slice(0, 5), ["-y", "-p", "@anthropic-ai/claude-code", "claude", "-p"]);
    assert.ok(claude.args.includes("--model"));
    assert.equal(claude.args[claude.args.indexOf("--model") + 1], "m");

    const codex = buildSpec({ adapter: "codex", prompt: "p" });
    assert.deepEqual(codex.args.slice(0, 5), ["-y", "-p", "@openai/codex", "codex", "exec"]);
  });
});

test("buildSpec keeps an adapter that is already on PATH", () => {
  const bin = makeBin("dsh");
  withPath(bin.dir, () => {
    const spec = buildSpec({ adapter: "dsh", prompt: "hi" });
    assert.equal(spec.file, bin.file);
    assert.deepEqual(spec.args, ["headless", "hi"]);
  });
});

test("--exec never guesses an npm package", () => {
  withPath("", () => {
    assert.throws(() => buildSpec({ exec: "not-installed-agent", prompt: "p" }), /was not found on PATH/);
  });
  const absolute = buildSpec({ exec: "/abs/fake-agent", prompt: "p" });
  assert.equal(absolute.file, "/abs/fake-agent");
  assert.deepEqual(absolute.args, ["p"]);
});

test("an unknown adapter is rejected", () => {
  assert.throws(() => buildSpec({ adapter: "warp", prompt: "p" }), /unknown adapter: warp/);
});

test("run reports a clear stderr when the executable is missing", () => {
  const result = run({ file: path.join(os.tmpdir(), "hive-runner-does-not-exist-cli") }, []);
  assert.equal(result.code, null);
  assert.match(result.stderr, /ENOENT|no such file/i);
});
