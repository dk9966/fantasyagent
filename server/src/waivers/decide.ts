import type { BudgetDecision } from "./budget.js";
import type { BreakoutDecision } from "./gate.js";
import type { Verdict } from "./judge.js";

export type Action = "auto" | "inbox" | "watch" | "pass";

export type Decision = { action: Action; reason: string };

export const AUTO_CONFIDENCE = 0.75;

const INBOX_CONFIDENCE = 0.6;

function noAddsLeft(budget: BudgetDecision): boolean {
  return budget.action === "skip" && /no adds/i.test(budget.reason);
}

function wantsAdd(verdict: Verdict): boolean {
  return (
    (verdict.verdict === "add_now" || verdict.verdict === "add_if_slot") &&
    verdict.confidence >= INBOX_CONFIDENCE &&
    verdict.play !== "none"
  );
}

/**
 * Merge the three signals. With no model, the gate and the budget decide.
 * With a verdict, that model decides the inbox: a stream or an injury fill
 * can be worth proposing even when the box-score gate is cold. Auto-claim
 * still needs the gate, the budget, and a confident long-term add or injury
 * fill. A stream waits for you, and a week with no adds left is a pass.
 */
export function decide(opts: {
  gate: BreakoutDecision;
  budget: BudgetDecision;
  verdict: Verdict | null;
}): Decision {
  const { gate, budget, verdict } = opts;

  if (noAddsLeft(budget)) {
    return { action: "pass", reason: budget.reason };
  }

  if (verdict?.verdict === "pass") {
    return { action: "pass", reason: verdict.rationale };
  }
  if (verdict?.verdict === "watch") {
    return { action: "watch", reason: verdict.rationale };
  }

  const gateAuto = gate.action === "auto_fa" || gate.action === "auto_waiver";
  const durable = verdict?.play === "long_term" || verdict?.play === "injury_fill";
  const judgeAuto = verdict ? verdict.verdict === "add_now" && verdict.confidence >= AUTO_CONFIDENCE && durable : true;
  if (gateAuto && budget.action === "spend_now" && judgeAuto) {
    return { action: "auto", reason: verdict?.rationale || gate.reason };
  }

  if (verdict && wantsAdd(verdict)) {
    return { action: "inbox", reason: verdict.rationale };
  }

  if (budget.action === "skip") {
    return { action: "pass", reason: budget.reason };
  }

  if (budget.action === "spend_now" || budget.action === "hold") {
    const reason = verdict?.rationale || `${gate.reason} ${budget.reason}`.trim();
    return { action: "inbox", reason };
  }

  return { action: "pass", reason: budget.reason };
}
