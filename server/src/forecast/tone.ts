/**
 * What the headlines about one player say, read with a fixed basketball word
 * list. Deterministic and free, so the same reading runs on archived
 * headlines in the backtest and on live intel.
 */

export type Tone = { headlines: number; injury: number; positive: number; negative: number };

const INJURY =
  /\b(injur\w*|surgery|sidelined|sprain\w*|strain\w*|torn|tear|fractur\w*|broken|setback|rehab\w*|re-?evaluat\w*|soreness|sore|load management|minutes restriction|acl|meniscus|achilles|hamstring|out (indefinitely|for)|(miss|misses|missing|to miss) (the )?(start|opener|season|preseason|camp|games|time|weeks|months))\b/i;
const POSITIVE =
  /\b(breakout|break out|expanded role|bigger role|larger role|leap|next level|career year|all-star|starting lineup|named starter|will start|cleared|fully healthy|fully recovered|full participant|ready for (the )?opener|added muscle|bulked|sleeper)\b/i;
const NEGATIVE =
  /\b(bench role|demoted|out of the rotation|reduced role|smaller role|trade request|wants out|holdout|suspend\w*|discontent|decline|struggl\w*|bust|overrated|concerns?)\b/i;
/** Stat and schedule pages carry wrong dates and say nothing. */
const NOISE = /\b(stats|stat line|per game|game log|schedule|tickets?|jersey|sneaker|shoe)\b/i;

/** "Headline - Publisher" to "Headline". */
export function headline(title: string): string {
  return title.replace(/\s+-\s+[^-]+$/, "").trim();
}

export function isNoise(title: string): boolean {
  return NOISE.test(title);
}

export function toneOf(titles: string[]): Tone {
  const tone: Tone = { headlines: 0, injury: 0, positive: 0, negative: 0 };
  for (const raw of new Set(titles.map(headline))) {
    if (!raw || isNoise(raw)) continue;
    tone.headlines += 1;
    if (INJURY.test(raw)) tone.injury += 1;
    else if (POSITIVE.test(raw)) tone.positive += 1;
    if (NEGATIVE.test(raw)) tone.negative += 1;
  }
  return tone;
}
