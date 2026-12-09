import { resolveProgram } from "./util.js";

/** npm package that publishes each built-in adapter, for the PATH -> npx fallback. */
const ADAPTER_PACKAGES = {
  dsh: ["@deepseek-ai/dsh"],
  claude: ["@anthropic-ai/claude-code"],
  codex: ["@openai/codex"],
};

/**
 * Turn a prompt into a spawn spec: { file, args, env }.
 * The prompt is always one argv element, never a shell string.
 *
 * The executable resolves as: explicit path -> PATH name -> `npx -y -p <pkg>`
 * for the built-in adapters. `--exec` never guesses a package: a bare name that
 * is not on PATH is a clear error instead of silently downloading something.
 */
export function buildSpec({ adapter = "dsh", exec, prompt, model, args = [], session = null }) {
  const extra = args.filter(Boolean);
  const env = model ? { HIVE_MODEL: model } : {};

  if (exec) {
    const program = resolveProgram(exec, []);
    if (program.missing) {
      throw new Error("--exec " + exec + " was not found on PATH; pass an absolute path or install it");
    }
    const id = session && typeof session.id === "string" && session.id !== "" ? session.id : null;
    const freshId = session && typeof session.newId === "string" ? session.newId : null;
    const sessionArgs = [];
    if (id) {
      if (adapter === "claude") sessionArgs.push("--resume", id);
      else if (adapter === "dsh") sessionArgs.push("--session-id", id);
      else if (adapter === "codex") sessionArgs.push("exec", "resume", id);
    } else if (freshId && adapter === "claude") {
      sessionArgs.push("--session-id", freshId, "--output-format", "text");
    }
    return { file: program.file, args: [...program.args, ...sessionArgs, prompt, ...extra], env };
  }

  if (!Object.hasOwn(ADAPTER_PACKAGES, adapter)) throw new Error("unknown adapter: " + adapter);
  const program = resolveProgram(adapter, ADAPTER_PACKAGES[adapter]);
  const prefix = program.args;
  const id = session && typeof session.id === "string" && session.id !== "" ? session.id : null;
  const freshId = session && typeof session.newId === "string" ? session.newId : null;
  if (adapter === "dsh") {
    const still = id ? ["--session-id", id] : [];
    return { file: program.file, args: [...prefix, "headless", ...still, ...extra, prompt], env };
  }
  if (adapter === "claude") {
    // A card keeps one session across attempts: first attempt claims an id,
    // later attempts resume it so a retry sees its own earlier work.
    const still = id ? ["--resume", id] : (freshId ? ["--session-id", freshId, "--output-format", "text"] : []);
    return { file: program.file, args: [...prefix, "-p", prompt, ...(model ? ["--model", model] : []), ...still, ...extra], env };
  }
  if (id) return { file: program.file, args: [...prefix, "exec", "resume", id, ...(model ? ["--model", model] : []), ...extra, prompt], env };
  return { file: program.file, args: [...prefix, "exec", ...(model ? ["--model", model] : []), ...extra, prompt], env };
}
