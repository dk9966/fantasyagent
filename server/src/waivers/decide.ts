import type { BudgetDecision } from "./budget.js";
import type { BreakoutDecision } from "./gate.js";
import type { Verdict } from "./judge.js";

export type Action = "auto" | "inbox" | "watch" | "pass";

export type Decision = { action: Action; reason: string };

export const AUTO_CONFIDENCE = 0.75;

/**
 * Merge the three signals. The numeric gate has the veto on auto-execution;
 * the judge can only lower a move, never promote it past the gate.
 * A null verdict means the LLM is not configured or failed; fall back to gate + budget.
 */
export function decide(opts: {
  gate: BreakoutDecision;
  budget: BudgetDecision;
  verdict: Verdict | null;
}): Decision {
  const { gate, budget, verdict } = opts;

  if (budget.action === "skip") {
    return { action: "pass", reason: budget.reason };
  }

  const gateAuto = gate.action === "auto_fa" || gate.action === "auto_waiver";
  const judgeAuto = verdict ? verdict.verdict === "add_now" && verdict.confidence >= AUTO_CONFIDENCE : true;
  if (gateAuto && budget.action === "spend_now" && judgeAuto) {
    return { action: "auto", reason: verdict?.rationale || gate.reason };
  }

  if (verdict?.verdict === "pass") {
    return { action: "pass", reason: verdict.rationale };
  }
  if (verdict?.verdict === "watch") {
    return { action: "watch", reason: verdict.rationale };
  }

  if (budget.action === "spend_now" || budget.action === "hold") {
    const reason = verdict?.rationale || `${gate.reason} ${budget.reason}`.trim();
    return { action: "inbox", reason };
  }

  return { action: "pass", reason: budget.reason };
}
