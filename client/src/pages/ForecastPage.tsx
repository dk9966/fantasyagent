import { Fragment, useEffect, useMemo, useState } from "react";
import { api, type Forecast, type ForecastPlayer, type ForecastReason, type StatLine } from "../api";

const COUNTING = ["PTS", "REB", "AST", "3PM", "STL", "BLK", "TO"] as const;
const PERCENTS = [
  { label: "FG%", made: "FGM", attempts: "FGA" },
  { label: "FT%", made: "FTM", attempts: "FTA" },
] as const;

type Sort = "market" | "risk" | "change";

const pct = (line: StatLine, made: "FGM" | "FTM", attempts: "FGA" | "FTA") => (line[attempts] > 0 ? line[made] / line[attempts] : 0);
const signed = (x: number, digits: number) => `${x > 0 ? "+" : ""}${x.toFixed(digits)}`;

/** Before the opener: ours vs the consensus. In season: the expected season average vs our opening-night line. */
function lines(player: ForecastPlayer): { ours: StatLine; against: StatLine } {
  return player.current
    ? { ours: player.current.season, against: player.preseason.perGame }
    : { ours: player.preseason.perGame, against: player.baseline.perGame };
}

function reasonText(reason: ForecastReason): string {
  const up = reason.points + reason.games / 10 > 0;
  switch (reason.feature) {
    case "market":
      return up ? "Drafted earlier than his projection says" : "Drafted later than his projection says";
    case "age":
      return up ? "Young; projections undersell growth" : "Age; projections undersell decline";
    case "bias":
      return "Projected games run high for everyone";
    case "injuryNews":
      return "Injury in his preseason headlines";
    default:
      return reason.feature;
  }
}

function reasonEffect(reason: ForecastReason): string {
  const parts = [];
  if (Math.abs(reason.points) >= 0.05) parts.push(`${signed(reason.points, 1)} pts`);
  if (Math.abs(reason.minutes) >= 0.05) parts.push(`${signed(reason.minutes, 1)} min`);
  if (Math.abs(reason.games) >= 0.5) parts.push(`${signed(reason.games, 0)} games`);
  return parts.join(", ");
}

function Delta({ value, digits, invert = false }: { value: number; digits: number; invert?: boolean }) {
  if (Math.abs(value) < 0.5 * 10 ** -digits) return null;
  const good = invert ? value < 0 : value > 0;
  return <span className={`forecast__delta forecast__delta--${good ? "up" : "down"}`}>{signed(value, digits)}</span>;
}

function Detail({ player }: { player: ForecastPlayer }) {
  const { current } = player;
  return (
    <div className="forecast__detail">
      <div>
        <h3 className="forecast__heading">Why our line differs</h3>
        {player.preseason.reasons.length ? (
          <ul className="forecast__list">
            {player.preseason.reasons.map((r) => (
              <li key={r.feature}>
                {reasonText(r)}: <span className="forecast__muted">{reasonEffect(r)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="forecast__muted">Nothing in his profile has moved projections in past seasons.</p>
        )}
        {current ? (
          <p className="forecast__muted">
            Played {current.played} of {current.teamGames} team games; expecting {current.remaining.toFixed(0)} more.
            {current.freshRole ? " New role, so his own games count for more." : ""}
            {current.gamesOut ? ` Out about ${current.gamesOut} more games.` : ""}
          </p>
        ) : null}
      </div>
      <div>
        <h3 className="forecast__heading">{current ? "Recent news" : "Preseason headlines"}</h3>
        {(current ? current.news : player.headlines).length ? (
          <ul className="forecast__list">
            {(current ? current.news : player.headlines).map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        ) : (
          <p className="forecast__muted">None found.</p>
        )}
      </div>
    </div>
  );
}

export function ForecastPage() {
  const [data, setData] = useState<Forecast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("market");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    api
      .forecast()
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, []);

  async function refresh() {
    setError(null);
    try {
      await api.refreshForecast();
      setQueued(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refresh failed");
    }
  }

  const inSeason = Boolean(data?.players.some((p) => p.current));
  const players = useMemo(() => {
    const wanted = search.trim().toLowerCase();
    const list = (data?.players ?? []).filter((p) => !wanted || p.name.toLowerCase().includes(wanted));
    const change = (p: ForecastPlayer) => {
      const { ours, against } = lines(p);
      return Math.abs(ours.PTS - against.PTS);
    };
    if (sort === "risk") return [...list].sort((a, b) => b.preseason.risk - a.preseason.risk);
    if (sort === "change") return [...list].sort((a, b) => change(b) - change(a));
    return list;
  }, [data, search, sort]);

  return (
    <section className="forecast">
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">Forecast</h1>
          <p className="pagehead__sub">
            {inSeason
              ? "Expected season averages: games played so far, padded with the opening-night line. Change is against that line."
              : "The FantasyPros consensus, corrected where five past seasons show it misses. Change is against the consensus."}
          </p>
        </div>
        <button className="button button--primary" type="button" disabled={queued} onClick={() => void refresh()}>
          {queued ? "Refresh queued" : "Refresh"}
        </button>
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}
      {data && !data.players.length ? <p className="status">No forecast yet. Refresh to build one; it takes a few minutes.</p> : null}
      {data?.players.length ? (
        <>
          <div className="toolbar">
            <input className="draft__search" placeholder="Find a player" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="draft__slot" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="market">By draft position</option>
              <option value="risk">By injury risk</option>
              <option value="change">By biggest change</option>
            </select>
            <span className="forecast__muted">
              As of {data.asOf}. Model fit on {data.fittedOn.length} seasons.
            </span>
          </div>
          <table className="roster forecast__table">
            <thead>
              <tr>
                <th>Player</th>
                <th>ADP</th>
                {COUNTING.map((s) => (
                  <th key={s}>{s}</th>
                ))}
                {PERCENTS.map((p) => (
                  <th key={p.label}>{p.label}</th>
                ))}
                <th>Games</th>
                <th>Miss 20+</th>
              </tr>
            </thead>
            <tbody>
              {players.map((p) => {
                const { ours, against } = lines(p);
                const games = p.current ? p.current.gp : p.preseason.gp;
                const gamesAgainst = p.current ? p.preseason.gp : p.baseline.gp;
                return (
                  <Fragment key={p.playerKey}>
                    <tr className={`forecast__row${open === p.playerKey ? " forecast__row--open" : ""}`} onClick={() => setOpen(open === p.playerKey ? null : p.playerKey)}>
                      <td>
                        <span className="roster__name">{p.name}</span>
                        <span className="roster__meta">
                          {p.team} · {p.positions.join(", ")}
                          {p.age != null ? ` · ${Math.floor(p.age)}` : ""}
                        </span>
                        {p.teamChanged ? <span className="forecast__tag">New team</span> : null}
                        {p.rookie ? <span className="forecast__tag">Rookie</span> : null}
                      </td>
                      <td className="forecast__cell">{p.marketRank ?? "-"}</td>
                      {COUNTING.map((s) => (
                        <td key={s} className="forecast__cell">
                          {ours[s].toFixed(1)}
                          <Delta value={ours[s] - against[s]} digits={1} invert={s === "TO"} />
                        </td>
                      ))}
                      {PERCENTS.map(({ label, made, attempts }) => (
                        <td key={label} className="forecast__cell">
                          {pct(ours, made, attempts).toFixed(3).slice(1)}
                          <Delta value={100 * (pct(ours, made, attempts) - pct(against, made, attempts))} digits={1} />
                        </td>
                      ))}
                      <td className="forecast__cell">
                        {games.toFixed(0)}
                        <Delta value={games - gamesAgainst} digits={0} />
                      </td>
                      <td className={`forecast__cell${p.preseason.risk >= 0.5 ? " forecast__cell--risk" : ""}`}>{Math.round(100 * p.preseason.risk)}%</td>
                    </tr>
                    {open === p.playerKey ? (
                      <tr>
                        <td colSpan={COUNTING.length + PERCENTS.length + 4}>
                          <Detail player={p} />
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
      {!data && !error ? <p className="status">Loading…</p> : null}
    </section>
  );
}
