/** Render the prompt an agent receives for one task card. */
export function renderTaskPrompt({ task, lessons = [], reason = "", agent, shadowDir, repoTop }) {
  const lines = [];
  lines.push("# Task " + task.id + ": " + task.title);
  lines.push("");
  lines.push("You are working as: " + (task.role || "worker") + " (agent " + agent + ").");
  lines.push("Repository: " + repoTop);
  lines.push("");

  if (task.goal) {
    lines.push("## Goal");
    lines.push(task.goal);
    lines.push("");
  }

  if (task.scope && task.scope.length > 0) {
    lines.push("## Scope (edit only these paths)");
    for (const path of task.scope) lines.push("- " + path);
    lines.push("");
  }

  if (task.acceptance) {
    lines.push("## Acceptance (the runner will run this on your commit)");
    lines.push("    " + task.acceptance);
    lines.push("");
  }

  if (reason) {
    lines.push("## Previous attempt failed with");
    lines.push(reason);
    lines.push("");
  }

  if (lessons.length > 0) {
    lines.push("## What earlier agents learned about these paths");
    for (const lesson of lessons) lines.push("- " + lesson);
    lines.push("");
  }

  if (shadowDir) {
    lines.push("## Output location");
    lines.push("Write your changes under " + shadowDir + ", preserving repository-relative paths.");
    lines.push("Do NOT modify the repository itself and do NOT commit; the runner commits your files.");
    lines.push("");
  } else {
    lines.push("## How to finish");
    lines.push("1. Edit only the scope paths.");
    lines.push("2. Commit your work before you exit (git add -A && git commit -m \"task " + task.id + ": ...\").");
    lines.push("   The runner verifies that HEAD moved; an exit without a commit counts as a failure.");
    lines.push("3. Do not run hive-tasks done; the runner records the result.");
    lines.push("");
  }

  return lines.join("\n");
}

/** Render the prompt for resolving a committed merge conflict. */
export function renderConflictPrompt({ id, paths = [], agent }) {
  return [
    "# Resolve merge conflict " + id,
    "",
    "You are agent " + agent + ". The repository HEAD contains committed conflict markers.",
    "",
    "1. Run: moc status --json      (find the conflict " + id + ")",
    "2. Inspect the offending commit: git show HEAD --stat, git show HEAD",
    "3. Resolve the markers in: " + (paths.length ? paths.join(", ") : "(see moc status)"),
    "4. Remove every <<<<<<< / ======= / >>>>>>> marker.",
    "5. Commit with a message that includes: Resolve: " + id,
    "",
    "Do not invent behaviour. Preserve both sides where they are compatible.",
    "",
  ].join("\n");
}
