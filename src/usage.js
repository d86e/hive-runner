/** "200k" / "1.5m" / "8000" -> number of tokens. */
export function parseBudget(input, fallback) {
  if (input === undefined || input === null || input === "") return fallback;
  const match = String(input).trim().match(/^(\d+(?:\.\d+)?)([km])?$/i);
  if (!match) throw new Error("invalid budget: " + input);
  const value = Number(match[1]);
  const unit = (match[2] || "").toLowerCase();
  return Math.round(value * (unit === "k" ? 1000 : unit === "m" ? 1000000 : 1));
}

/**
 * Pull token usage out of an agent's output. Recognises the shapes the harnesses
 * emit (usage objects, total_tokens) and falls back to zero.
 */
export function extractUsage(stdout) {
  let best = 0;
  for (const line of String(stdout || "").split("\n")) {
    const text = line.trim();
    if (!text.startsWith("{")) continue;
    let parsed;
    try { parsed = JSON.parse(text); } catch { continue; }
    const usage = parsed.usage || parsed.result && parsed.result.usage || null;
    const total = (usage && (usage.total_tokens || (usage.input_tokens || 0) + (usage.output_tokens || 0))) || parsed.total_tokens || 0;
    if (Number.isFinite(total) && total > best) best = total;
  }
  if (best > 0) return best;

  let sum = 0;
  for (const key of ["total_tokens", "input_tokens", "output_tokens"]) {
    const pattern = new RegExp('"' + key + '"\\s*:\\s*(\\d+)', "g");
    let match;
    while ((match = pattern.exec(String(stdout || ""))) !== null) sum += Number(match[1]);
  }
  return sum;
}
