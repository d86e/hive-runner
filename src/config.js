import fs from "node:fs";
import path from "node:path";

/**
 * A deliberately small YAML subset: nested maps, inline maps, scalars, comments.
 * Everything we need for .hive/roles.yaml, and nothing else.
 */
export function parseYaml(text) {
  const root = {};
  const stack = [{ indent: -1, node: root }];

  for (const raw of text.split("\n")) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const line = raw.replace(/\s+#.*$/, "");
    const indent = line.match(/^\s*/)[0].length;
    const body = line.trim();
    if (!body) continue;

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].node;

    const at = body.indexOf(":");
    if (at < 0) continue;
    const key = body.slice(0, at).trim();
    const rest = body.slice(at + 1).trim();

    if (rest === "") {
      const child = {};
      parent[key] = child;
      stack.push({ indent, node: child });
    } else if (rest.startsWith("{")) {
      parent[key] = parseFlow(rest);
    } else {
      parent[key] = scalar(rest);
    }
  }
  return root;
}

function parseFlow(text) {
  const inner = text.replace(/^\{/, "").replace(/\}$/, "");
  const out = {};
  for (const part of splitTop(inner)) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    out[part.slice(0, at).trim()] = scalar(part.slice(at + 1).trim());
  }
  return out;
}

function splitTop(text) {
  const parts = [];
  let current = "";
  let quote = null;
  for (const char of text) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === ",") {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function scalar(value) {
  const text = String(value).trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^-?\d+$/.test(text)) return Number(text);
  return text;
}

/** Load .hive/roles.yaml; a missing file is an empty config. */
export function loadRoles(repoTop, file) {
  const target = path.resolve(repoTop, file || ".hive/roles.yaml");
  if (!fs.existsSync(target)) return {};
  return parseYaml(fs.readFileSync(target, "utf8"));
}

/** Role configuration with sane defaults; unknown roles fall back to the defaults. */
export function roleConfig(roles, role) {
  const entry = roles[role] || {};
  return {
    adapter: entry.adapter || null,
    model: entry.model || null,
    prompt: entry.prompt || null,
    args: Array.isArray(entry.args) ? entry.args.map(String) : entry.args ? [String(entry.args)] : [],
  };
}

/** Read a role contract file, or return an empty string. */
export function readRolePrompt(repoTop, file) {
  if (!file) return "";
  const target = path.resolve(repoTop, file);
  if (!fs.existsSync(target)) return "";
  return fs.readFileSync(target, "utf8").trim();
}
