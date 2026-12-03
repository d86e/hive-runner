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
export function buildSpec({ adapter = "dsh", exec, prompt, model, args = [] }) {
  const extra = args.filter(Boolean);
  const env = model ? { HIVE_MODEL: model } : {};

  if (exec) {
    const program = resolveProgram(exec, []);
    if (program.missing) {
      throw new Error("--exec " + exec + " was not found on PATH; pass an absolute path or install it");
    }
    return { file: program.file, args: [...program.args, prompt, ...extra], env };
  }

  if (!Object.hasOwn(ADAPTER_PACKAGES, adapter)) throw new Error("unknown adapter: " + adapter);
  const program = resolveProgram(adapter, ADAPTER_PACKAGES[adapter]);
  const prefix = program.args;
  if (adapter === "dsh") return { file: program.file, args: [...prefix, "headless", ...extra, prompt], env };
  if (adapter === "claude") return { file: program.file, args: [...prefix, "-p", prompt, ...(model ? ["--model", model] : []), ...extra], env };
  return { file: program.file, args: [...prefix, "exec", ...(model ? ["--model", model] : []), ...extra, prompt], env };
}
