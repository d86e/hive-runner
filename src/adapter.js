/**
 * Turn a prompt into a spawn spec: { file, args }.
 * The prompt is always passed as one argument, never through a shell, so backticks,
 * dollars and quotes in code snippets cannot be interpreted.
 */
export function buildSpec({ adapter = "dsh", exec, prompt }) {
  if (exec) return { file: exec, args: [prompt] };
  if (adapter === "dsh") return { file: "dsh", args: ["headless", prompt] };
  if (adapter === "claude") return { file: "claude", args: ["-p", prompt] };
  if (adapter === "codex") return { file: "codex", args: ["exec", prompt] };
  throw new Error("unknown adapter: " + adapter);
}
