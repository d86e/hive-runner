/** Default number of cards a plan may create. */
export const DEFAULT_MAX_CARDS = 50;

/**
 * --max-cards value: a positive integer, or 0 for no cap (Infinity).
 * Throws on anything else so the caller can report invalid usage.
 */
export function parseMaxCards(input) {
  const value = Number(input);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error("--max-cards must be 0 (unlimited) or a positive integer");
  }
  return value === 0 ? Infinity : value;
}

/**
 * Validate the plan the queen wrote. Returns an error message, or null when valid.
 * A plan is a non-empty array of cards; every card needs a title and a non-empty
 * acceptance command. The card-count check applies only to a finite limit:
 * --max-cards 0 (Infinity) means unlimited, so the length is not checked at all.
 */
export function validatePlan(plan, maxCards = DEFAULT_MAX_CARDS) {
  if (!Array.isArray(plan) || plan.length === 0) return "plan must be a non-empty array";
  if (Number.isFinite(maxCards) && plan.length > maxCards) {
    return "plan has " + plan.length + " cards, more than --max-cards " + maxCards;
  }
  for (const entry of plan) {
    if (!entry || !entry.title) return "every card needs a title";
    if (!entry.acceptance || !String(entry.acceptance).trim()) {
      return 'card "' + entry.title + '" has no acceptance command';
    }
  }
  return null;
}
