import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type Team } from "../api";

function when(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString();
}

export function TeamsPage() {
  const navigate = useNavigate();
  const [teams, setTeams] = useState<Team[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"sync" | "board" | null>(null);

  async function load() {
    const data = await api.teams();
    setTeams(data.teams);
    return data.teams;
  }

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, []);

  async function sync() {
    setBusy("sync");
    setError(null);
    try {
      await api.syncTeams();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setBusy(null);
    }
  }

  async function openBoard() {
    setBusy("board");
    setError(null);
    try {
      const { teamId } = await api.openLocalDraft({ numTeams: 16, draftPosition: null });
      navigate(`/teams/${teamId}/draft`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open the board");
      setBusy(null);
    }
  }

  return (
    <section>
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">Teams</h1>
          <p className="pagehead__sub">Your leagues. A private draft room is read with this Yahoo login.</p>
        </div>
        <div className="pagehead__actions">
          <button className="button" type="button" disabled={busy != null} onClick={() => void openBoard()}>
            {busy === "board" ? "Opening…" : "Open a draft board"}
          </button>
          <button className="button button--primary" type="button" disabled={busy != null} onClick={() => void sync()}>
            {busy === "sync" ? "Syncing…" : "Sync from Yahoo"}
          </button>
        </div>
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}
      {!teams.length ? (
        <p className="status">No NBA teams yet. Sync after you sign in.</p>
      ) : (
        <ul className="teamlist">
          {teams.map((team) => (
            <li key={team.id}>
              <Link className="teamcard" to={team.leagueKey === "local" ? `/teams/${team.id}/draft` : `/teams/${team.id}`}>
                <span className="teamcard__name">{team.name}</span>
                <span className="teamcard__league">{team.leagueName} · {team.season}</span>
                <span className="teamcard__meta">Last lineup {when(team.lastLineupRunAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
