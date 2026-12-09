/**
 * Gate ordering: two labels turn the board into a release pipeline.
 *
 *   base cards          ordinary work cards (no gate tag)
 *   gate:group          module/functional-group test cards
 *   gate:overall        overall (smoke/e2e/regression/performance/compat/security/docs) test cards
 *
 * One round dispatches only the cards the current phase allows:
 *
 *   phase 'base'      some base card is not done          -> no gate card runs
 *   phase 'group'     base all done, some group gate open -> only gate:group cards run
 *   phase 'overall'   group gates all done               -> only gate:overall cards run
 *   phase 'released'  every overall gate card done       -> nothing left to dispatch
 *   phase 'no-overall' base+group done but NO overall gate card exists
 *                      -> nothing left to dispatch; the repository must declare its overall gate
 *
 * A failed card is not done, so it stays outstanding and blocks the next gate.
 *
 * Ported from dsh-hive-runner/lib/gates.js; keep the ordering identical.
 *
 * @module hive-runner/supervise
 */
import { exe, run, tail } from "./util.js";

/** Tag marking a functional-group test card. */
export const GATE_GROUP_TAG = "gate:group";
/** Tag marking an overall (release) test card. */
export const GATE_OVERALL_TAG = "gate:overall";

/** The gate a card participates in, or null for an ordinary work card. */
export function gateOf(card) {
  const tags = Array.isArray(card?.tags) ? card.tags : [];
  if (tags.includes(GATE_OVERALL_TAG)) return "overall";
  if (tags.includes(GATE_GROUP_TAG)) return "group";
  return null;
}

/** Compact progress of one group of cards. */
function progressOf(cards) {
  const done = cards.filter((card) => card.state === "done").length;
  return {
    total: cards.length,
    done,
    outstanding: cards.length - done,
    failed: cards.filter((card) => card.state === "failed").length,
  };
}

/**
 * Compute the current gate phase and whether a release is allowed.
 * @param {object[]} tasks all cards of one repository (any state)
 * @returns {{ phase: string, base: object, group: object, overall: object, releaseReady: boolean, reason: string }}
 */
export function gatePhase(tasks) {
  // Draft and superseded cards are not work: they never gate progress.
  // (Both are flags on a four-state card, never states.)
  const cards = Array.isArray(tasks)
    ? tasks.filter((card) => card !== null && typeof card === "object"
      && card.draft !== true && card.superseded !== true)
    : [];
  const base = cards.filter((card) => gateOf(card) === null);
  const group = cards.filter((card) => gateOf(card) === "group");
  const overall = cards.filter((card) => gateOf(card) === "overall");
  const state = {
    base: progressOf(base),
    group: progressOf(group),
    overall: progressOf(overall),
    releaseReady: false,
    reason: "",
  };
  if (state.base.outstanding > 0) {
    return { ...state, phase: "base", reason: "waiting for " + state.base.outstanding + " base card(s) to finish" };
  }
  if (state.group.outstanding > 0) {
    return { ...state, phase: "group", reason: "waiting for " + state.group.outstanding + " group gate card(s)" };
  }
  if (state.overall.total === 0) {
    return {
      ...state,
      phase: "no-overall",
      reason: "no overall gate card: add cards tagged " + GATE_OVERALL_TAG + " (smoke/e2e/regression/...) before release",
    };
  }
  if (state.overall.outstanding > 0) {
    return { ...state, phase: "overall", reason: "waiting for " + state.overall.outstanding + " overall gate card(s)" };
  }
  return { ...state, phase: "released", releaseReady: true, reason: "all gates green; release is allowed" };
}

/** Whether one card may be dispatched in the given phase. */
export function gateAllows(card, phase) {
  const gate = gateOf(card);
  if (gate === null) return phase === "base" || phase === "ungated" || phase === "unknown";
  if (gate === "group") return phase === "group";
  return phase === "overall";
}

/** Filter a ready list down to the cards the current phase allows. */
export function filterByPhase(cards, phase) {
  const list = Array.isArray(cards) ? cards : [];
  return list.filter((card) => gateAllows(card, phase));
}

/**
 * Reopen claims whose TTL expired: CLI mode has no resident supervisor, so a run
 * that died without releasing its claims would otherwise leave cards claimed
 * forever and invisible to the ready list. Failure is tolerated (a warning on
 * stderr) so a round can still make progress.
 * @param {string} repo repository top level
 * @returns {string[]} ids the unstick command reopened
 */
export function reconcile(repo) {
  const result = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["unstick", "--json"], { cwd: repo });
  if (result.code !== 0) {
    process.stderr.write("hive-run: warning: hive-tasks unstick failed: " + tail(result.stderr) + "\n");
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout || "{}");
  } catch {
    process.stderr.write("hive-run: warning: hive-tasks unstick returned invalid JSON\n");
    return [];
  }
  const ids = Array.isArray(parsed) ? parsed : parsed?.reopened;
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
}

/**
 * Read every live card on the board, newest state first as hive-tasks returns it.
 * @param {string} repo repository top level
 * @returns {object[]}
 */
export function readBoard(repo) {
  const result = run(exe("hive-tasks", "HIVE_TASKS_BIN", ["hive-tasks"]), ["list", "--json"], { cwd: repo });
  if (result.code !== 0) throw new Error("hive-tasks list failed: " + tail(result.stderr));
  let parsed;
  try {
    parsed = JSON.parse(result.stdout || "[]");
  } catch {
    throw new Error("hive-tasks list returned invalid JSON");
  }
  if (Array.isArray(parsed)) return parsed;
  if (parsed !== null && typeof parsed === "object" && Array.isArray(parsed.items)) return parsed.items;
  throw new Error("hive-tasks list returned an unexpected shape");
}
