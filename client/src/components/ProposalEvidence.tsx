type Verdict = {
  verdict: string;
  play?: string;
  confidence: number;
  horizon: string;
  roleChange: boolean;
  evidence: string[];
  risks: string[];
};

type Evidence = {
  verdict?: Verdict | null;
  gain?: { weekGainPoints: number; weekGainGames: number; rosGain: number; categoryGain: number | null };
  budget?: { action: string; reason: string };
  gate?: { action: string; reason: string };
  add?: {
    usableGames?: number;
    gamesThisWeek?: string[];
    projection?: { perGame: number; minutesTrend: number | null; recentMinutes: number | null };
    news?: Array<{ headline: string; description: string; published: string }>;
    teammatesOut?: Array<{ name: string; position: string; status: string; returnDate: string | null }>;
  };
  drop?: { usableGames?: number; projection?: { perGame: number } };
  league?: { addsRemaining: number | null; maxWeeklyAdds: number | null; isPointsLeague: boolean };
};

const PLAY_LABEL: Record<string, string> = {
  long_term: "long-term add",
  stream: "stream",
  injury_fill: "injury replacement",
};

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function signed(value: number, digits = 1): string {
  const fixed = value.toFixed(digits);
  return value > 0 ? `+${fixed}` : fixed;
}

export function ProposalEvidence({ evidence, compact = false }: { evidence: Record<string, unknown>; compact?: boolean }) {
  const e = evidence as Evidence;
  if (!e.gain && !e.verdict) return null;
  const unit = e.league?.isPointsLeague === false ? "z" : "fpts";
  const budgetLine =
    e.league?.maxWeeklyAdds != null && e.league.addsRemaining != null
      ? `${e.league.addsRemaining} of ${e.league.maxWeeklyAdds} adds left`
      : "no weekly add cap";

  return (
    <div className="evidence">
      <ul className="evidence__facts">
        {e.verdict ? (
          <li className="evidence__fact">
            Model: <strong>{e.verdict.verdict.replaceAll("_", " ")}</strong> at {pct(e.verdict.confidence)}
            {e.verdict.play && PLAY_LABEL[e.verdict.play] ? ` · ${PLAY_LABEL[e.verdict.play]}` : ""}
            {e.verdict.roleChange ? " · role change" : ""}
          </li>
        ) : null}
        {e.gain ? (
          <li className="evidence__fact">
            This week: <strong>{signed(e.gain.weekGainGames, 0)} usable games</strong>, {signed(e.gain.weekGainPoints)} {unit}
            {" · "}rest of season {signed(e.gain.rosGain, 0)} {unit}
          </li>
        ) : null}
        {e.add?.projection && e.drop?.projection ? (
          <li className="evidence__fact">
            Per game {e.add.projection.perGame.toFixed(1)} vs {e.drop.projection.perGame.toFixed(1)} {unit}
            {e.add.projection.minutesTrend != null ? ` · minutes ${signed(e.add.projection.minutesTrend * 100, 0)}%` : ""}
          </li>
        ) : null}
        {e.budget ? (
          <li className="evidence__fact">
            Add budget: <strong>{e.budget.action.replace("_", " ")}</strong> · {e.budget.reason} · {budgetLine}
          </li>
        ) : null}
      </ul>

      {compact ? null : (
        <>
          {e.add?.teammatesOut?.length ? (
            <p className="evidence__line">
              Teammates out:{" "}
              {e.add.teammatesOut
                .map((t) => `${t.name} (${t.position}, ${t.status}${t.returnDate ? `, back ${t.returnDate}` : ""})`)
                .join("; ")}
            </p>
          ) : null}
          {e.verdict?.evidence?.length ? (
            <ul className="evidence__list">
              {e.verdict.evidence.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {e.verdict?.risks?.length ? (
            <p className="evidence__line evidence__line--risk">Risks: {e.verdict.risks.join(" · ")}</p>
          ) : null}
          {e.add?.news?.length ? (
            <ul className="evidence__news">
              {e.add.news.slice(0, 3).map((n) => (
                <li key={n.headline} className="evidence__newsitem">
                  <span className="evidence__headline">{n.headline}</span>
                  <span className="evidence__newsbody">{n.description}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
