/**
 * Turn a prompt into a spawn spec: { file, args, env }.
 * The prompt is always one argv element, never a shell string.
 */
export function buildSpec({ adapter = "dsh", exec, prompt, model, args = [] }) {
  const extra = args.filter(Boolean);
  const env = model ? { HIVE_MODEL: model } : {};
  if (exec) return { file: exec, args: [prompt, ...extra], env };

  if (adapter === "dsh") return { file: "dsh", args: ["headless", ...extra, prompt], env };
  if (adapter === "claude") return { file: "claude", args: ["-p", prompt, ...(model ? ["--model", model] : []), ...extra], env };
  if (adapter === "codex") return { file: "codex", args: ["exec", ...(model ? ["--model", model] : []), ...extra, prompt], env };
  throw new Error("unknown adapter: " + adapter);
}
