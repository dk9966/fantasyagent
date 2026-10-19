import { Fragment, useEffect, useMemo, useState } from "react";
import { api, type BudgetStat, type PrepBoard, type PrepPlayer, type PrepTeam, type SeasonLine, type StatLine } from "../api";
import { CategoryBars } from "../components/CategoryBars";

const COUNTING = ["PTS", "REB", "AST", "3PM", "STL", "BLK", "TO"] as const;
const PERCENTS = [
  { label: "FG%", made: "FGM", attempts: "FGA" },
  { label: "FT%", made: "FTM", attempts: "FTA" },
] as const;
const POSITIONS = ["PG", "SG", "SF", "PF", "C"];
const BUDGET_LABEL: Record<BudgetStat, string> = {
  FGA: "shots (with threes and turnovers)",
  FTA: "free throws",
  REB: "rebounds",
  AST: "assists",
};

type Sort = "value" | "market" | "bargain" | "change";

const rate = (line: StatLine, made: "FGM" | "FTM", attempts: "FGA" | "FTA") => (line[attempts] > 0 ? line[made] / line[attempts] : 0);
const signed = (x: number, digits: number) => `${x > 0 ? "+" : ""}${x.toFixed(digits)}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const isAdjusted = (p: PrepPlayer) => p.notes.length > 0;

function Delta({ value, digits, invert = false }: { value: number; digits: number; invert?: boolean }) {
  if (Math.abs(value) < 0.5 * 10 ** -digits) return null;
  const good = invert ? value < 0 : value > 0;
  return <span className={`delta delta--${good ? "up" : "down"}`}>{signed(value, digits)}</span>;
}

function LineRow({ label, line }: { label: string; line: SeasonLine | null }) {
  if (!line) return null;
  const { perGame } = line;
  return (
    <tr>
      <td>{label}</td>
      <td className="datatable__cell">{line.gp.toFixed(0)}</td>
      <td className="datatable__cell">{perGame.MIN ? perGame.MIN.toFixed(1) : "-"}</td>
      {COUNTING.map((s) => (
        <td key={s} className="datatable__cell">
          {perGame[s].toFixed(1)}
        </td>
      ))}
      {PERCENTS.map(({ label: name, made, attempts }) => (
        <td key={name} className="datatable__cell">
          {rate(perGame, made, attempts).toFixed(3).slice(1)} <span className="detail__muted">({perGame[attempts].toFixed(1)})</span>
        </td>
      ))}
    </tr>
  );
}

function Detail({ player, board }: { player: PrepPlayer; board: PrepBoard }) {
  const { news } = player;
  return (
    <div className="detail">
      <div>
        <h3 className="detail__heading">Per game</h3>
        <table className="prep__lines">
          <thead>
            <tr>
              <th />
              <th>GP</th>
              <th>MIN</th>
              {COUNTING.map((s) => (
                <th key={s}>{s}</th>
              ))}
              {PERCENTS.map((p) => (
                <th key={p.label}>{p.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <LineRow label="Yahoo" line={player.yahoo} />
            <LineRow label="Ours" line={player.final} />
            <LineRow label="2025-26" line={player.lastSeason} />
          </tbody>
        </table>
        <p className="detail__muted">
          Minutes from {player.minutesSource === "espn" ? "ESPN's projection" : player.minutesSource === "last season" ? "last season" : "his projected production"}; Yahoo does
          not project minutes.
        </p>
        <h3 className="detail__heading">Category value per game</h3>
        <CategoryBars scores={player.scores} line={player.final.perGame} games={player.final.gp} categories={board.league.categories} />
        <h3 className="detail__heading">How we got from Yahoo's line to ours</h3>
        {player.notes.length ? (
          <ul className="detail__list">
            {player.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : (
          <p className="detail__muted">Yahoo's line stands: no news worth a change, and his team has room for it.</p>
        )}
      </div>
      <div>
        <h3 className="detail__heading">News</h3>
        {news ? (
          <>
            <span className={`tag${news.status === "healthy" ? "" : " tag--risk"}`}>{news.status}</span>
            <span className={`tag${news.outlook === "down" ? " tag--risk" : ""}`}>outlook {news.outlook}</span>
            <p>{news.summary}</p>
            {news.reddit ? <p className="detail__muted">Fantasy chatter: {news.reddit}</p> : null}
            <ul className="detail__list">
              {news.items.map((item) => (
                <li key={item.url + item.title}>
                  <a className="prep__link" href={item.url} target="_blank" rel="noreferrer">
                    {item.title}
                  </a>{" "}
                  <span className="detail__muted">
                    {item.source}
                    {item.date ? `, ${item.date}` : ""}
                  </span>
                  <br />
                  {item.takeaway}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="detail__muted">Not researched.</p>
        )}
      </div>
    </div>
  );
}

function TeamPanel({ team }: { team: PrepTeam }) {
  const moved = (Object.keys(team.usageFactor) as BudgetStat[]).filter((s) => Math.abs(team.usageFactor[s] - 1) >= 0.01);
  return (
    <div className="panel prep__team">
      <p className="prep__teamline">
        <strong>{team.team}</strong>: Yahoo projects {team.players} players whose minutes add up to {pct(team.minutesLoad)} of a typical team's.
        {team.minutesLoad > 1
          ? " The excess comes off the bench first."
          : " The rotation fills half the gap, bench first; players nobody projected take the rest."}
      </p>
      <p className="prep__teamline">
        {moved.length
          ? `Against what the team should produce, everyone's share moves: ${moved.map((s) => `${BUDGET_LABEL[s]} ${signed(100 * (team.usageFactor[s] - 1), 0)}%`).join(", ")}.`
          : "Every stat fits the team's budget."}
      </p>
    </div>
  );
}

export function PrepPage() {
  const [board, setBoard] = useState<PrepBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [position, setPosition] = useState("");
  const [adpFrom, setAdpFrom] = useState("");
  const [adpTo, setAdpTo] = useState("");
  const [sort, setSort] = useState<Sort>("value");
  const [adjustedOnly, setAdjustedOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    api
      .prep()
      .then(setBoard)
      .catch((err: Error) => setError(err.message));
  }, []);

  const players = useMemo(() => {
    const wanted = search.trim().toLowerCase();
    const from = Number(adpFrom) || 0;
    const to = Number(adpTo) || Number.POSITIVE_INFINITY;
    const list = (board?.players ?? []).filter(
      (p) =>
        (!wanted || p.name.toLowerCase().includes(wanted)) &&
        (!team || p.team === team) &&
        (!position || p.positions.includes(position)) &&
        p.marketRank >= from &&
        p.marketRank <= to &&
        (!adjustedOnly || isAdjusted(p)),
    );
    const by: Record<Sort, (p: PrepPlayer) => number> = {
      value: (p) => p.valueRank,
      market: (p) => p.marketRank,
      bargain: (p) => p.valueRank - p.marketRank,
      change: (p) => -Math.abs(p.valueRank - p.yahooValueRank),
    };
    return [...list].sort((a, b) => by[sort](a) - by[sort](b));
  }, [board, search, team, position, adpFrom, adpTo, sort, adjustedOnly]);

  const teamLoad = board?.teams.find((t) => t.team === team);
  const columns = COUNTING.length + PERCENTS.length + 6;

  return (
    <section>
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">Draft prep</h1>
          <p className="pagehead__sub">
            Yahoo's projections, corrected for news and for what each team can produce, valued for this league.
            {board
              ? ` ${board.league.numTeams} teams draft ${board.league.rosterSize} rounds, so ${board.league.draftPicks} players go; values are against the top ${board.league.poolSize}, and anyone outside that on both our list and the market's is left off.`
              : ""}
          </p>
        </div>
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}
      {board ? (
        <>
          <div className="toolbar">
            <input className="draft__search" placeholder="Find a player" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="draft__slot" value={team} onChange={(e) => setTeam(e.target.value)}>
              <option value="">All teams</option>
              {board.teams.map((t) => (
                <option key={t.team} value={t.team}>
                  {t.team}
                </option>
              ))}
            </select>
            <select className="draft__slot" value={position} onChange={(e) => setPosition(e.target.value)}>
              <option value="">All positions</option>
              {POSITIONS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <label className="toggle">
              ADP
              <input className="draft__slot prep__range" inputMode="numeric" placeholder="from" value={adpFrom} onChange={(e) => setAdpFrom(e.target.value)} />
              <input className="draft__slot prep__range" inputMode="numeric" placeholder="to" value={adpTo} onChange={(e) => setAdpTo(e.target.value)} />
            </label>
            <select className="draft__slot" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="value">By our value</option>
              <option value="market">By ADP</option>
              <option value="bargain">By value over ADP</option>
              <option value="change">By change from Yahoo</option>
            </select>
            <label className="toggle">
              <input type="checkbox" checked={adjustedOnly} onChange={(e) => setAdjustedOnly(e.target.checked)} />
              Changed only
            </label>
            <span className="detail__muted">
              {players.length} players. Built {new Date(board.generatedAt).toLocaleString()}.
            </span>
          </div>
          {teamLoad ? <TeamPanel team={teamLoad} /> : null}
          <table className="roster datatable">
            <thead>
              <tr>
                <th>#</th>
                <th>Player</th>
                <th title="Yahoo ADP where it has one (12-team leagues stop near 125), Yahoo's rank after that">ADP</th>
                <th>Value</th>
                <th>GP</th>
                <th>MIN</th>
                {COUNTING.map((s) => (
                  <th key={s}>{s}</th>
                ))}
                {PERCENTS.map((p) => (
                  <th key={p.label}>{p.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {players.map((p) => {
                const ours = p.final.perGame;
                const theirs = p.yahoo.perGame;
                return (
                  <Fragment key={p.id}>
                    <tr className={`datatable__row${open === p.id ? " datatable__row--open" : ""}`} onClick={() => setOpen(open === p.id ? null : p.id)}>
                      <td className="datatable__cell">
                        {p.valueRank}
                        <Delta value={p.yahooValueRank - p.valueRank} digits={0} />
                      </td>
                      <td>
                        <span className="roster__name">{p.name}</span>
                        <span className="roster__meta">
                          {p.team} · {p.positions.join(", ")}
                        </span>
                        {p.yahooStatus || (p.news && p.news.outlook !== "neutral") ? (
                          <span className="prep__tags">
                            {p.yahooStatus ? <span className="tag tag--risk">{p.yahooStatus}</span> : null}
                            {p.news && p.news.outlook !== "neutral" ? (
                              <span className={`tag${p.news.outlook === "down" ? " tag--risk" : ""}`}>news {p.news.outlook}</span>
                            ) : null}
                          </span>
                        ) : null}
                      </td>
                      <td className="datatable__cell">
                        {p.marketRank}
                        <span className="prep__sub">{p.adp != null ? `ADP ${p.adp.toFixed(1)}` : `rank ${p.yahooRank}`}</span>
                      </td>
                      <td className="datatable__cell">
                        {p.value.toFixed(2)}
                        <Delta value={p.value - p.yahooValue} digits={2} />
                      </td>
                      <td className="datatable__cell">
                        {p.final.gp.toFixed(0)}
                        <Delta value={p.final.gp - p.yahoo.gp} digits={0} />
                      </td>
                      <td className="datatable__cell">
                        {ours.MIN.toFixed(1)}
                        <Delta value={ours.MIN - theirs.MIN} digits={1} />
                      </td>
                      {COUNTING.map((s) => (
                        <td key={s} className="datatable__cell">
                          {ours[s].toFixed(1)}
                          <Delta value={ours[s] - theirs[s]} digits={1} invert={s === "TO"} />
                        </td>
                      ))}
                      {PERCENTS.map(({ label, made, attempts }) => (
                        <td key={label} className="datatable__cell">
                          {rate(ours, made, attempts).toFixed(3).slice(1)}
                          <span className="prep__sub">{ours[attempts].toFixed(1)} att</span>
                        </td>
                      ))}
                    </tr>
                    {open === p.id ? (
                      <tr>
                        <td colSpan={columns}>
                          <Detail player={p} board={board} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </>
      ) : null}
      {!board && !error ? <p className="status">Loading…</p> : null}
    </section>
  );
}
