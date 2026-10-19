import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

export function LoginPage() {
  const navigate = useNavigate();
  const params = new URLSearchParams(window.location.search);
  const yahooError = params.get("error");
  const [teams, setTeams] = useState(16);
  const [slot, setSlot] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function openDraft(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.localLogin();
      const { teamId } = await api.openLocalDraft({
        numTeams: teams,
        draftPosition: slot ? Number(slot) : null,
      });
      navigate(`/teams/${teamId}/draft`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open the draft");
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="login__card">
        <p className="login__eyebrow">Yahoo Fantasy Basketball</p>
        <h1 className="login__title">Let the agent set your lineup overnight.</h1>
        <p className="login__copy">
          Sign in with Yahoo. Lineups run by themselves. Add/drop and trades wait in your inbox,
          except a high-bar waiver breakout with an unlocked drop.
        </p>
        {yahooError ? <p className="login__error">{yahooError}</p> : null}
        <a className="button button--primary" href="/auth/yahoo">
          Continue with Yahoo
        </a>

        <div className="login__divider">or draft tonight</div>
        <form className="login__form" onSubmit={(event) => void openDraft(event)}>
          <p className="login__copy">
            No Yahoo key needed. The board uses ESPN projections, and you type each player the other teams take. A
            private room needs the Yahoo account that's in the draft: sign in above, then open a board from Teams.
          </p>
          <div className="login__fields">
            <label className="login__field">
              Teams
              <select
                value={teams}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setTeams(next);
                  if (slot && Number(slot) > next) setSlot("");
                }}
              >
                {Array.from({ length: 13 }, (_, i) => i + 8).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="login__field">
              Your slot
              <select value={slot} onChange={(e) => setSlot(e.target.value)}>
                <option value="">Set on the board</option>
                {Array.from({ length: teams }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {error ? <p className="login__error">{error}</p> : null}
          <button className="button button--primary login__submit" type="submit" disabled={busy}>
            {busy ? "Loading the board…" : "Open live draft"}
          </button>
        </form>
      </div>
    </div>
  );
}
