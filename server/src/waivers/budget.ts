/**
 * Weekly add-budget policy. Decides whether a positive-value move is worth
 * spending one of this week's limited adds today, or whether to hold.
 */

export type BudgetInput = {
  /** null means the league has no weekly add cap. */
  addsRemaining: number | null;
  daysLeftInWeek: number;
  weekGainGames: number;
  weekGainPoints: number;
  rosGain: number;
  roleChange: boolean;
  tradeDeadlineWeek: boolean;
};

export type BudgetAction = "spend_now" | "hold" | "skip";

export type BudgetDecision = { action: BudgetAction; reason: string };

const LATE_WEEK_DAYS = 2;

export function decideBudget(input: BudgetInput): BudgetDecision {
  if (input.addsRemaining != null && input.addsRemaining <= 0) {
    return { action: "skip", reason: "No adds left this week" };
  }

  const lateWeek = input.daysLeftInWeek <= LATE_WEEK_DAYS;
  const roleUpgrade = input.roleChange && input.rosGain > 0;

  if (input.tradeDeadlineWeek && !roleUpgrade) {
    return { action: "hold", reason: "Trade-deadline week: only spend on role changes" };
  }

  if (roleUpgrade) {
    return { action: "spend_now", reason: "Role change with rest-of-season upside" };
  }

  if (input.addsRemaining == null) {
    if (input.weekGainPoints > 0 || input.rosGain > 0) {
      return { action: "spend_now", reason: "No add cap and the move is a net gain" };
    }
    return { action: "skip", reason: "Not a net gain" };
  }

  const lastAdd = input.addsRemaining === 1;
  if (lastAdd && !lateWeek) {
    return { action: "hold", reason: "Keeping the last add in reserve until late in the week" };
  }

  if (input.weekGainGames >= 2 && input.weekGainPoints > 0) {
    return { action: "spend_now", reason: `+${input.weekGainGames} usable games this week` };
  }

  if (lateWeek && input.weekGainGames >= 1 && input.weekGainPoints > 0) {
    return { action: "spend_now", reason: "Late week: +1 usable game is worth an add" };
  }

  if (input.weekGainPoints > 0 || input.rosGain > 0) {
    return { action: "hold", reason: "Gain is real but not worth an add yet; revisit late week" };
  }

  return { action: "skip", reason: "Not a net gain" };
}
