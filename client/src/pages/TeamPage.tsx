import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type RosterPlayer, type Team } from "../api";

export function TeamPage() {
  const { id } = useParams();
  const [team, setTeam] = useState<Team | null>(null);
  const [players, setPlayers] = useState<RosterPlayer[]>([]);
  const [date, setDate] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    if (!id) return;
    const [meta, roster] = await Promise.all([api.team(id), api.roster(id)]);
    setTeam(meta.team);
    setPlayers(roster.players);
    setDate(roster.date);
    setResult(roster.lastLineupResult);
  }

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [id]);

  async function run(kind: "lineup" | "waivers" | "trades") {
    if (!id) return;
    setBusy(kind);
    setError(null);
    try {
      if (kind === "lineup") await api.runLineup(id);
      if (kind === "waivers") await api.runWaivers(id);
      if (kind === "trades") await api.runTrades(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Run failed");
    } finally {
      setBusy(null);
    }
  }

  async function toggleLock(player: RosterPlayer) {
    if (!id) return;
    await api.setLock(id, player.playerKey, !player.locked);
    setPlayers((current) =>
      current.map((row) =>
        row.playerKey === player.playerKey ? { ...row, locked: !player.locked } : row,
      ),
    );
  }

  async function toggleAuto(next: boolean) {
    if (!id) return;
    const data = await api.patchTeam(id, { autoLineup: next });
    setTeam(data.team);
  }

  if (!team) return <p className="status">{error || "Loading team…"}</p>;

  if (team.leagueKey === "local") {
    return (
      <section>
        <div className="pagehead">
          <div>
            <h1 className="pagehead__title">{team.name}</h1>
            <p className="pagehead__sub">Local draft. This team is not connected to Yahoo.</p>
          </div>
          <Link className="button button--primary" to={`/teams/${team.id}/draft`}>
            Open draft
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section>
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">{team.name}</h1>
          <p className="pagehead__sub">
            {team.leagueName} · roster date {date}
          </p>
        </div>
        <div className="toolbar">
          <Link className="button" to={`/teams/${team.id}/draft`}>
            Draft
          </Link>
          <Link className="button button--ghost" to={`/teams/${team.id}/activity`}>
            Activity
          </Link>
        </div>
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}

      <div className="toolbar">
        <label className="toggle">
          <input
            type="checkbox"
            checked={team.autoLineup}
            onChange={(e) => void toggleAuto(e.target.checked)}
          />
          Auto-set lineups
        </label>
        <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void run("lineup")}>
          {busy === "lineup" ? "Setting lineup…" : "Run lineup"}
        </button>
        <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void run("waivers")}>
          {busy === "waivers" ? "Scanning…" : "Scan waivers"}
        </button>
        <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void run("trades")}>
          {busy === "trades" ? "Scanning…" : "Scan trades"}
        </button>
      </div>

      {result ? (
        <div className="banner">
          Last lineup run applied {String(result.applied ?? 0)} moves for {String(result.date ?? date)}.
        </div>
      ) : null}

      <table className="roster">
        <thead>
          <tr>
            <th>Player</th>
            <th>Slot</th>
            <th>Game</th>
            <th>Recent</th>
            <th>Lock</th>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <tr key={player.playerKey} className={player.locked ? "roster__row roster__row--locked" : "roster__row"}>
              <td>
                <span className="roster__name">{player.name}</span>
                <span className="roster__meta">
                  {player.editorialTeamAbbr} · {player.eligiblePositions.filter((p) => p !== "Util").join("/")}
                  {player.status ? ` · ${player.status}` : ""}
                </span>
              </td>
              <td>{player.selectedPosition}</td>
              <td>{player.hasGame ? "Yes" : "No"}</td>
              <td>{player.recentPoints.toFixed(1)}</td>
              <td>
                <button
                  className={player.locked ? "button button--lock" : "button"}
                  type="button"
                  onClick={() => void toggleLock(player)}
                >
                  {player.locked ? "Locked" : "Droppable"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        Locked players are never dropped. Unlock the weaker ones if you want the agent to cut them for a
        breakout or an inbox add.
      </p>
    </section>
  );
}
