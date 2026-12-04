import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { RUNNER } from "./helpers.mjs";
import { parse } from "../src/cli.js";
import { DEFAULT_MAX_CARDS, parseMaxCards, validatePlan } from "../src/plan.js";
import { renderPlannerPrompt, renderReslicePrompt } from "../src/prompt.js";

/** Cards that pass every check except the ones under test. */
function cards(count) {
  return Array.from({ length: count }, (_, index) => ({
    key: "T" + index,
    title: "operation " + index,
    acceptance: "npm test -- operation-" + index,
  }));
}

const PLAN_FILE = "/repo/.hive/plan.json";

function planner(maxCards) {
  return renderPlannerPrompt({ goal: "users", maxCards, repoTop: "/repo", planFile: PLAN_FILE });
}

test("the plan card limit defaults to 50", () => {
  assert.equal(DEFAULT_MAX_CARDS, 50);
  assert.equal(parse([]).maxCards, DEFAULT_MAX_CARDS);
  assert.equal(parse(["plan", "--goal", "users"]).maxCards, 50);
});

test("--max-cards 0 means unlimited", () => {
  assert.equal(parseMaxCards("0"), Infinity);
  assert.equal(parse(["plan", "--max-cards", "0"]).maxCards, Infinity);
  assert.equal(parse(["plan", "--max-cards", "6"]).maxCards, 6);
  assert.throws(() => parseMaxCards("-1"), /--max-cards/);
  assert.throws(() => parseMaxCards("half"), /--max-cards/);
});

test("an invalid --max-cards is a usage error (exit 2)", () => {
  const result = spawnSync(process.execPath, [RUNNER, "--max-cards", "-1"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--max-cards/);
});

test("the plan length is checked only when the limit is finite", () => {
  assert.equal(validatePlan(cards(50)), null);
  assert.match(validatePlan(cards(51)), /more than --max-cards 50/);
  assert.match(validatePlan(cards(51), 6), /more than --max-cards 6/);
  assert.equal(validatePlan(cards(120), Infinity), null);
  assert.match(validatePlan([], Infinity), /non-empty array/);
  assert.match(validatePlan(null, Infinity), /non-empty array/);
});

test("validatePlan still rejects a card without acceptance", () => {
  assert.match(validatePlan([{ title: "no check" }]), /has no acceptance command/);
  assert.match(validatePlan([{ title: "blank", acceptance: "   " }]), /has no acceptance command/);
  assert.match(validatePlan([{ title: "no check" }], Infinity), /has no acceptance command/);
  assert.match(validatePlan([{ acceptance: "true" }]), /needs a title/);
});

test("the planner prompt encodes fine-grained cards, acceptance and examples", () => {
  const prompt = planner(50);
  assert.match(prompt, /It must be a non-empty array of at most 50 objects/);
  assert.match(prompt, /One card = one independently verifiable operation or functional point/);
  assert.match(prompt, /one function,\none endpoint, one page element, one migration, one test file/);
  assert.match(prompt, /Finer cards complete\nmore often and fail less/);
  assert.match(prompt, /Prefer 60 small cards over 6 big ones/);
  assert.match(prompt, /meaningless micro-steps/);
  assert.match(prompt, /"open the file"/);
  assert.match(prompt, /Every card MUST carry an executable acceptance command/);
  assert.match(prompt, /No acceptance means no card/);
  assert.match(prompt, /under 15 minutes/);
  assert.match(prompt, /implicit dependency in after/);
  // Worked examples: one bad card and the three good slices.
  assert.match(prompt, /Bad card: "implement the user system"/);
  assert.match(prompt, /user table migration \+ index/);
  assert.match(prompt, /POST \/users handler \+ 400 validation/);
  assert.match(prompt, /UserForm submit button disabled state/);
  // The pre-existing contract stays in place.
  assert.match(prompt, /scope entries are paths, or resource keys/);
  assert.match(prompt, /JSON array of the objects above/);
  assert.match(prompt, /Do not modify the repository, do not commit, do not run hive-tasks/);
});

test("an unlimited planner prompt does not state a fixed cap", () => {
  const prompt = planner(Infinity);
  assert.match(prompt, /non-empty array of objects, with no fixed limit/);
  assert.doesNotMatch(prompt, /at most/);
});

test("the re-slice prompt carries the same fine-grained rules", () => {
  const prompt = renderReslicePrompt({
    cards: [{ id: "stuck-1", state: "failed", title: "implement users", reason: "timeout", scope: ["src/users.ts"] }],
    maxCards: 50,
    planFile: PLAN_FILE,
  });
  assert.match(prompt, /one independently verifiable operation/);
  assert.match(prompt, /Prefer 60 small cards over 6 big ones/);
  assert.match(prompt, /Every card MUST carry an executable acceptance command/);
  assert.match(prompt, /under 15 minutes/);
  assert.match(prompt, /user table migration \+ index/);
  assert.match(prompt, /at most 50 cards/);
});

test("the usage text documents the new default and 0 = unlimited", () => {
  const result = spawnSync(process.execPath, [RUNNER, "--help"], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--max-cards 50/);
  assert.match(result.stdout, /default 50; 0 = unlimited/);
});
