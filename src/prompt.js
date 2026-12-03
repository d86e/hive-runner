/** Render the prompt an agent receives for one task card. */
export function renderTaskPrompt({ task, lessons = [], reason = "", agent, shadowDir, repoTop, roleContract = "" }) {
  const lines = [];
  lines.push("# Task " + task.id + ": " + task.title);
  lines.push("");
  lines.push("You are working as: " + (task.role || "worker") + " (agent " + agent + ").");
  lines.push("Repository: " + repoTop);
  lines.push("");

  if (roleContract) {
    lines.push("## Role contract");
    lines.push(roleContract);
    lines.push("");
  }

  if (task.goal) {
    lines.push("## Goal");
    lines.push(task.goal);
    lines.push("");
  }

  if (task.scope && task.scope.length > 0) {
    lines.push("## Scope (edit only these paths or resources)");
    for (const entry of task.scope) lines.push("- " + entry);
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
    lines.push("2. Commit your work before you exit.");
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
  ].join("\n");
}

/** Render the planner (queen) prompt: produce plan.json, nothing else. */
export function renderPlannerPrompt({ goal, maxCards, repoTop, cards = [], planFile }) {
  const lines = [
    "# Plan: " + goal,
    "",
    "You are the queen. Read the repository, then write a plan file. You do NOT write code.",
    "",
    "## Output",
    "Write JSON to: " + planFile,
    "It must be an array of at most " + maxCards + " objects:",
    "",
    '  { "key": "T1", "title": "...", "role": "coder|tester|reviewer|architect",',
    '    "goal": "...", "scope": ["path or resource key"], "after": ["T0"],',
    '    "priority": 0, "acceptance": "a shell command that proves it worked" }',
    "",
    "## Rules",
    "1. Every card needs an acceptance command. A card without one is rejected.",
    "2. Dependencies go in after, by key. Only real ordering; do not chain everything.",
    "3. scope entries are paths, or resource keys such as resource:port:3000.",
    "4. Prefer few, coarse cards over many small ones.",
    "5. Do not modify the repository, do not commit, do not run hive-tasks yourself.",
    "",
    "## Repository",
    repoTop,
  ];
  if (cards.length > 0) {
    lines.push("");
    lines.push("## Existing cards");
    for (const card of cards.slice(0, 40)) lines.push("- " + card.id + " [" + card.state + "] " + card.title + " (" + card.role + ")");
  }
  return lines.join("\n");
}

/** Render the re-slice prompt: split stuck cards into smaller ones. */
export function renderReslicePrompt({ cards, maxCards, planFile }) {
  const lines = [
    "# Re-slice stuck work",
    "",
    "These cards failed repeatedly. Split them into smaller cards that can succeed.",
    "",
    "## Stuck cards",
  ];
  for (const card of cards) {
    lines.push("- " + card.id + " [" + card.state + "] " + card.title + " — " + (card.reason || "no reason recorded"));
    if (card.scope && card.scope.length) lines.push("  scope: " + card.scope.join(", "));
  }
  lines.push("");
  lines.push("## Output");
  lines.push("Write JSON to: " + planFile + " (at most " + maxCards + " cards).");
  lines.push("Same shape as a plan: key, title, role, goal, scope, after, priority, acceptance.");
  lines.push("Every card needs an acceptance command.");
  lines.push("Do not modify the repository. The runner blocks the original cards afterwards.");
  return lines.join("\n");
}
