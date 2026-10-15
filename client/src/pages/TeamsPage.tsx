import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Team } from "../api";

function when(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString();
}

export function TeamsPage() {
  const [teams, setTeams] = useState<Team[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api.teams();
    setTeams(data.teams);
    return data.teams;
  }

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, []);

  async function sync() {
    setBusy(true);
    setError(null);
    try {
      await api.syncTeams();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">Teams</h1>
          <p className="pagehead__sub">Your leagues. A local draft does not need Yahoo.</p>
        </div>
        <button className="button button--primary" type="button" disabled={busy} onClick={() => void sync()}>
          {busy ? "Syncing…" : "Sync from Yahoo"}
        </button>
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
