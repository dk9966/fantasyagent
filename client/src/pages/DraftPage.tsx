import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  api,
  type AvailablePlayer,
  type BoardPlayer,
  type BuildFit,
  type Category,
  type DraftCandidate,
  type DraftField,
  type DraftPlan,
  type DraftReview,
  type DraftState,
  type IntelBullet,
  type IntelFeedItem,
  type Team,
} from "../api";
import { CategoryBars } from "../components/CategoryBars";
import { applyLocalPick, applyLocalReset, applyLocalSetup } from "../draft/apply-pick";
import { IntelList } from "../components/IntelList";

const POLL_MS = 8_000;

async function settle(queue: { current: Promise<unknown> }) {
  let pending = queue.current;
  for (;;) {
    await pending.catch(() => undefined);
    if (queue.current === pending) break;
    pending = queue.current;
  }
}

function buildLabel(build: BuildFit["build"]): string {
  return build.punt.length ? `Punt ${build.punt.join(" + ")}` : "Balanced";
}

function pickAction(ours: boolean): string {
  return ours ? "Draft" : "They took him";
}

function percent(x: number): string {
  return `${Math.round(x * 100)}%`;
}

function unitOf(field: DraftField): string {
  return field.scoring === "week" ? "weeks" : "categories";
}

function positions(player: { positions: string[] }): string {
  return player.positions.filter((p) => p !== "Util").join("/") || "—";
}

function sumScores(players: BoardPlayer[], categories: Category[]): Record<Category, number> {
  const out = {} as Record<Category, number>;
  for (const cat of categories) out[cat] = players.reduce((sum, p) => sum + (p.scores[cat] ?? 0), 0);
  return out;
}

export function DraftPage() {
  const { id } = useParams();
  const [team, setTeam] = useState<Team | null>(null);
  const [state, setState] = useState<DraftState | null>(null);
  const [feed, setFeed] = useState<IntelFeedItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showBoard, setShowBoard] = useState(false);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState("");
  const [resetting, setResetting] = useState(false);
  const [roomLink, setRoomLink] = useState("");
  const [roomNote, setRoomNote] = useState<string | null>(null);
  // Bumped on every local click so a slower save cannot paint over a newer pick.
  const revision = useRef(0);
  // Bumped on every board fetch so an older poll cannot paint over a newer one.
  const fetchGen = useRef(0);
  // A timer reload that arrived while Poll now was in flight, run once the click finishes.
  const heldReload = useRef(false);
  const epoch = useRef(0);
  const queue = useRef(Promise.resolve());
  const stateRef = useRef<DraftState | null>(null);
  const showBoardRef = useRef(showBoard);
  const busyRef = useRef<string | null>(null);
  const idRef = useRef(id);
  const seenId = useRef(id);
  showBoardRef.current = showBoard;
  idRef.current = id;

  const publish = useCallback((rev: number, draft: DraftState, immediate = false) => {
    const apply = () => {
      setState((current) => {
        if (revision.current !== rev) return current;
        stateRef.current = draft;
        return draft;
      });
    };
    // A click should paint with the button. Timer reloads can wait so typing stays responsive.
    if (immediate) apply();
    else startTransition(apply);
  }, []);

  const load = useCallback(async (rev = revision.current, poll = false) => {
    const teamId = idRef.current;
    if (!teamId) return;
    // The 8s timer must not start a second fetch that throws this click's response away.
    // That second fetch also skips Yahoo when the last sync was under 8s ago.
    if (!poll && busyRef.current === "poll") {
      heldReload.current = true;
      return;
    }
    const gen = ++fetchGen.current;
    const [meta, draft, intel] = await Promise.all([
      api.team(teamId),
      api.draft(teamId, showBoardRef.current, poll),
      api.recentIntel(20),
    ]);
    if (revision.current !== rev || gen !== fetchGen.current) return;
    setTeam(meta.team);
    setFeed(intel.facts);
    publish(rev, draft, poll);
  }, [publish]);

  const refresh = useCallback(async () => {
    await settle(queue);
    await load(revision.current);
  }, [load]);

  useEffect(() => {
    if (seenId.current !== id) {
      seenId.current = id;
      revision.current += 1;
      epoch.current += 1;
      stateRef.current = null;
      busyRef.current = null;
      setBusy(null);
      setState(null);
      setTeam(null);
    }
    let cancelled = false;
    refresh().catch((err: Error) => {
      if (!cancelled) setError(err.message);
    });
    return () => {
      cancelled = true;
    };
  }, [id, showBoard, refresh]);

  const polling =
    state != null && state.draft.status !== "done" && (state.draft.mode === "yahoo" || state.draft.roomLeagueId != null);
  const commentaryPending = Boolean(state?.commentary?.pending);
  useEffect(() => {
    if (polling || !commentaryPending) return;
    const timer = setTimeout(() => {
      refresh().catch((err: Error) => setError(err.message));
    }, 4_000);
    return () => clearTimeout(timer);
  }, [polling, commentaryPending, refresh]);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => {
      refresh().catch((err: Error) => setError(err.message));
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  const pickPlayer = useCallback((playerKey: string) => {
    if (busyRef.current) return;
    const teamId = idRef.current;
    const current = stateRef.current;
    if (!teamId || !current) return;
    const next = applyLocalPick(current, playerKey);
    if (next === current) return;

    const ticket = epoch.current;
    const rev = ++revision.current;
    stateRef.current = next;
    setState(next);
    setError(null);

    queue.current = queue.current.catch(() => undefined).then(async () => {
      if (epoch.current !== ticket) return;
      try {
        await api.draftPick(teamId, playerKey);
        if (revision.current !== rev || epoch.current !== ticket) return;
        const draft = await api.draft(teamId, showBoardRef.current);
        if (revision.current !== rev || epoch.current !== ticket) return;
        publish(rev, draft);
      } catch (err) {
        epoch.current += 1;
        const failed = ++revision.current;
        setError(err instanceof Error ? err.message : "Pick failed");
        try {
          const draft = await api.draft(teamId, showBoardRef.current);
          publish(failed, draft);
        } catch (reloadErr) {
          setError(reloadErr instanceof Error ? reloadErr.message : "Pick failed");
        }
      }
    });
  }, [publish]);

  async function act(label: string, fn: () => Promise<unknown>) {
    busyRef.current = label;
    const rev = ++revision.current;
    setBusy(label);
    setError(null);
    let wrote = false;
    try {
      await settle(queue);
      if (revision.current !== rev) return;
      await fn();
      wrote = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : `${label} failed`);
      const failed = ++revision.current;
      await load(failed).catch(() => undefined);
    } finally {
      if (busyRef.current === label) busyRef.current = null;
      setBusy(null);
    }
    // A reload that started before the write must not paint back over it.
    if (!wrote || revision.current !== rev) return;
    const applied = ++revision.current;
    await load(applied).catch((err: Error) => setError(err.message));
  }

  async function pollNow() {
    if (busyRef.current) return;
    busyRef.current = "poll";
    const rev = ++revision.current;
    setBusy("poll");
    setError(null);
    try {
      await settle(queue);
      if (revision.current !== rev) return;
      await load(rev, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Poll failed");
    } finally {
      if (busyRef.current === "poll") {
        busyRef.current = null;
        setBusy(null);
      }
    }
    if (!heldReload.current || busyRef.current) return;
    heldReload.current = false;
    await load(revision.current).catch((err: Error) => setError(err.message));
  }

  function updateSetup(patch: { numTeams?: number; rosterSize?: number; draftPosition?: number | null }) {
    const current = stateRef.current;
    const teamId = idRef.current;
    if (!current || !teamId || current.picks.length || busyRef.current) return;
    const next = applyLocalSetup(current, patch);
    stateRef.current = next;
    setState(next);
    void act("setup", () => api.patchDraft(teamId, patch));
  }

  function followRoom(event: FormEvent) {
    event.preventDefault();
    const teamId = idRef.current;
    const current = stateRef.current;
    if (!teamId || !current || busyRef.current) return;
    const url = roomLink.trim();
    if (!url) return;
    const league = url.match(/draftclient\/nba\/(\d+)/i)?.[1];
    const switching = current.picks.length > 0 && league !== current.draft.roomLeagueId;
    if (switching && !window.confirm("Replace this board with the picks from that room?")) return;
    void act("room", async () => {
      setRoomNote(null);
      const result = await api.followDraftRoom(teamId, url);
      setRoomNote(
        result.unmatched.length
          ? `Couldn't match ${result.unmatched.join(", ")}. Those picks still count.`
          : null,
      );
    });
  }

  function stopRoom() {
    const teamId = idRef.current;
    if (!teamId || busyRef.current) return;
    setRoomNote(null);
    void act("stop", () => api.stopDraftRoom(teamId));
  }

  function clearBoard() {
    const current = stateRef.current;
    const teamId = idRef.current;
    if (!current?.picks.length || !teamId || busyRef.current) return;
    const message = current.draft.roomLeagueId
      ? "Clear every pick and stop following the room?"
      : "Clear every pick and start the board over?";
    if (!window.confirm(message)) return;
    const next = applyLocalReset(current);
    stateRef.current = next;
    setState(next);
    setResetting(true);
    void act("reset", () => api.resetDraft(teamId)).finally(() => setResetting(false));
  }

  const leading = useMemo(() => {
    if (!state) return [];
    const weight = new Map(state.recommendation.weights.map((w) => [w.buildId, w.weight]));
    return [...state.recommendation.builds]
      .sort((a, b) => (weight.get(b.build.id) ?? 0) - (weight.get(a.build.id) ?? 0) || b.fit - a.fit)
      .slice(0, 3)
      .map((fit) => ({ fit, weight: weight.get(fit.build.id) ?? 0 }));
  }, [state]);

  const filtered = useMemo(() => {
    if (!state) return [];
    const q = query.trim().toLowerCase();
    return state.recommendation.candidates.filter((c) => {
      if (q && !c.player.name.toLowerCase().includes(q) && !c.player.team.toLowerCase().includes(q)) return false;
      if (position && !c.player.positions.includes(position)) return false;
      return true;
    });
  }, [state, query, position]);

  if (!team || !state) return <p className="status">{error || "Loading draft…"}</p>;

  const { draft, recommendation } = state;
  const puntOf = leading[0]?.fit.build.punt ?? [];
  const top = recommendation.candidates.slice(0, 3);
  const rest = showBoard ? filtered : recommendation.candidates.slice(3);
  const picksAway = state.ourNextPick != null ? state.ourNextPick - state.currentPick : null;
  const started = state.picks.length > 0;
  const followed = Boolean(draft.roomLeagueId);
  const lockTitle = started ? "Clear picks to change this" : followed ? "The room sets this" : undefined;
  const lastSync = draft.lastSyncAt ? new Date(draft.lastSyncAt).toLocaleTimeString() : "never";

  return (
    <section className="draft">
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">{team.name} draft</h1>
          <p className="pagehead__sub">
            {team.leagueName} · {draft.numTeams} teams · {draft.rosterSize} rounds
            {draft.mode === "yahoo" ? ` · Yahoo sync ${lastSync}` : ""}
            {draft.roomLeagueId ? ` · room ${draft.roomLeagueId} synced ${lastSync}` : ""}
          </p>
        </div>
        {draft.mode === "manual" ? null : (
          <Link className="button button--ghost" to={`/teams/${team.id}`}>
            Team
          </Link>
        )}
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}
      {roomNote ? <p className="banner">{roomNote}</p> : null}
      {resetting ? <p className="status">Clearing the board…</p> : null}

      <div className="toolbar">
        {draft.mode === "manual" ? (
          <>
            <label className="toggle">
              Teams
              <select
                className="draft__slot"
                value={draft.numTeams}
                disabled={started || followed || Boolean(busy)}
                title={lockTitle}
                onChange={(e) => updateSetup({ numTeams: Number(e.target.value) })}
              >
                {Array.from({ length: 13 }, (_, i) => i + 8).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="toggle">
              Rounds
              <select
                className="draft__slot"
                value={draft.rosterSize}
                disabled={started || followed || Boolean(busy)}
                title={lockTitle}
                onChange={(e) => updateSetup({ rosterSize: Number(e.target.value) })}
              >
                {Array.from({ length: 13 }, (_, i) => i + 8).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        <label className="toggle">
          Your slot
          <select
            className="draft__slot"
            value={draft.draftPosition ?? ""}
            disabled={started || followed || Boolean(busy)}
            title={lockTitle}
            onChange={(e) => updateSetup({ draftPosition: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">unknown</option>
            {Array.from({ length: draft.numTeams }, (_, i) => i + 1).map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </select>
        </label>
        {draft.mode === "yahoo" || draft.roomLeagueId ? (
          <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void pollNow()}>
            {busy === "poll" ? "Polling…" : "Poll now"}
          </button>
        ) : null}
        <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void act("refresh", () => api.refreshProjections(team.id))}>
          {busy === "refresh" ? "Refreshing…" : "Refresh projections"}
        </button>
        <button
          className="button button--ghost"
          type="button"
          disabled={Boolean(busy) || state.picks.at(-1)?.source === "room" || state.picks.at(-1)?.source === "yahoo" || !state.picks.length}
          onClick={() => void act("undo", () => api.undoDraftPick(team.id))}
        >
          Undo last pick
        </button>
        {draft.mode === "manual" ? (
          <button
            className="button button--ghost"
            type="button"
            disabled={Boolean(busy) || !state.picks.length}
            onClick={clearBoard}
          >
            Clear picks
          </button>
        ) : null}
      </div>

      {draft.mode === "manual" ? (
        <form className="draft__room" onSubmit={followRoom}>
          <input
            className="draft__link"
            value={roomLink}
            placeholder="Paste a Yahoo draft link"
            spellCheck={false}
            onChange={(e) => setRoomLink(e.target.value)}
          />
          <button className="button" type="submit" disabled={Boolean(busy) || !roomLink.trim()}>
            {busy === "room" ? "Reading room…" : "Follow room"}
          </button>
          {followed ? (
            <button className="button button--ghost" type="button" disabled={Boolean(busy)} onClick={stopRoom}>
              Stop
            </button>
          ) : null}
        </form>
      ) : null}
      {draft.mode === "manual" && !followed ? (
        <p className="hint draft__roomhint">
          Paste the draft link. Picks already made fill in, and you are on the clock when the next one is your slot. A
          private room is read with the Yahoo account signed in here, and that account has to be in the draft.
        </p>
      ) : null}

      <div className={`draft__clock draft__clock--${state.onTheClock}`}>
        {state.onTheClock === "done" ? (
          <strong>Draft complete</strong>
        ) : (
          <>
            <strong>
              Pick {state.currentPick} · Round {state.round}
            </strong>
            <span>
              {state.onTheClock === "us"
                ? "You are on the clock"
                : state.ourSlot == null
                  ? started
                    ? `Slot ${state.clockSlot} is on the clock.`
                    : `Slot ${state.clockSlot} is on the clock. Set your slot so you know when you pick.`
                  : picksAway != null
                    ? `Slot ${state.clockSlot} is on the clock. Your next pick is ${state.ourNextPick} (${picksAway} away)`
                    : "No picks left"}
            </span>
          </>
        )}
      </div>

      <div className="draft__grid">
        <div className="draft__main">
          {state.review ? <ReviewSection review={state.review} categories={state.categories} /> : null}
          {state.commentary ? <CommentaryCard block={state.commentary} /> : null}
          {state.onTheClock !== "done" ? (
            <TakenSearch
              players={state.available}
              ours={state.onTheClock === "us"}
              clockSlot={state.clockSlot}
              busy={Boolean(busy)}
              currentPick={state.currentPick}
              onPick={pickPlayer}
            />
          ) : null}
          <h2 className="draft__heading">Recommended</h2>
          <ol className="picklist">
            {top.map((c, i) => (
              <CandidateCard
                key={c.player.playerKey}
                candidate={c}
                rank={i + 1}
                categories={state.categories}
                punt={puntOf}
                intel={state.intel[c.player.playerKey] ?? []}
                busy={Boolean(busy)}
                ours={state.onTheClock === "us"}
                playoff={recommendation.field.playoff}
                onPick={() => pickPlayer(c.player.playerKey)}
              />
            ))}
          </ol>

          <div className="draft__boardhead">
            <h2 className="draft__heading">{showBoard ? "Board" : "Next up"}</h2>
            <div className="toolbar">
              {showBoard ? (
                <>
                  <input className="draft__search" placeholder="Search name or team" value={query} onChange={(e) => setQuery(e.target.value)} />
                  <select className="draft__slot" value={position} onChange={(e) => setPosition(e.target.value)}>
                    <option value="">Any position</option>
                    {["PG", "SG", "SF", "PF", "C"].map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              <button className="button button--ghost" type="button" onClick={() => setShowBoard((v) => !v)}>
                {showBoard ? "Show top 12" : "Full board"}
              </button>
            </div>
          </div>
          <table className="roster board">
            <thead>
              <tr>
                <th>Player</th>
                <th>ADP</th>
                <th>{recommendation.field.playoff ? "Title" : "Win %"}</th>
                <th>Profile</th>
                <th>Lasts</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rest.map((c) => (
                <tr key={c.player.playerKey} className={c.player.gp <= 0 ? "board__row board__row--out" : "board__row"}>
                  <td>
                    <span className="roster__name">{c.player.name}</span>
                    <span className="roster__meta">
                      {c.player.team} · {positions(c.player)}
                      {c.player.injuryStatus && c.player.injuryStatus !== "ACTIVE" ? ` · ${c.player.injuryStatus}` : ""}
                    </span>
                  </td>
                  <td>{c.player.adp != null ? c.player.adp.toFixed(1) : "—"}</td>
                  <td>{percent(recommendation.field.playoff ? (c.titleOdds ?? 0) : c.winRate)}</td>
                  <td>
                    <CategoryBars scores={c.player.scores} line={c.player.line} games={c.player.gp} categories={state.categories} punt={puntOf} />
                  </td>
                  <td>{state.ourNextPick != null ? `${Math.round(c.survivalNext * 100)}%` : "—"}</td>
                  <td className="board__actions">
                    <button className="button" type="button" disabled={Boolean(busy)} onClick={() => pickPlayer(c.player.playerKey)}>
                      {pickAction(state.onTheClock === "us")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            Type the player another team just took and press Enter. When the clock says you are up, that same box drafts him for you.
            {draft.mode === "yahoo" ? " Yahoo writes the same picks in every few seconds." : ""}
          </p>
        </div>

        <aside className="draft__side">
          <section className="panel">
            <h2 className="panel__title">Picks ({state.picks.length}/{state.totalPicks})</h2>
            <ul className="mini">
              {[...state.picks].reverse().slice(0, 24).map((p) => (
                <li key={p.pick} className={p.isOurs ? "mini__item mini__item--ours" : "mini__item"}>
                  <span>
                    {p.pick}. {p.name}
                  </span>
                  <span className="mini__meta">
                    {p.source === "yahoo" ? "yahoo" : `slot ${p.slot}`}
                    {p.team ? ` · ${p.team}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {draft.status === "prep" && draft.mode === "yahoo" ? (
            <PlanPanel
              plan={draft.plan}
              busy={busy === "plan"}
              disabled={Boolean(busy) || draft.draftPosition == null}
              onWrite={() => void act("plan", () => api.writeDraftPlan(team.id))}
            />
          ) : null}
          <section className="panel">
            <h2 className="panel__title">Strategy</h2>
            <p className="panel__note">Same lean the backtest uses. Early rounds split the weight. Later rounds follow the best one.</p>
            <ul className="builds">
              {leading.map(({ fit, weight }) => (
                <li key={fit.build.id} className="builds__item">
                  <div className="builds__head">
                    <span className="builds__name">{buildLabel(fit.build)}</span>
                    <span className="builds__weight">{Math.round(weight * 100)}%</span>
                  </div>
                  <div className="builds__meta">
                    {recommendation.field.playoff
                      ? `title odds ${percent(fit.titleOdds ?? 0)} if drafted to the end`
                      : `wins ${percent(fit.fit)} of ${unitOf(recommendation.field)} if drafted to the end`}
                  </div>
                  {fit.anchors.length ? (
                    <div className="builds__anchors">Rises: {fit.anchors.map((a) => a.name).join(", ")}</div>
                  ) : null}
                </li>
              ))}
            </ul>
            {recommendation.openSlots.length ? (
              <p className="panel__note">Open starting slots: {recommendation.openSlots.join(", ")}</p>
            ) : null}
          </section>

          <FieldPanel field={recommendation.field} slotNames={state.slotNames} numCategories={state.categories.length} />

          <section className="panel">
            <h2 className="panel__title">Your roster ({state.roster.length})</h2>
            {state.roster.length ? (
              <>
                <CategoryBars scores={sumScores(state.roster, state.categories)} categories={state.categories} punt={puntOf} scale={Math.max(3, state.roster.length)} />
                <ul className="mini">
                  {state.roster.map((p) => (
                    <li key={p.playerKey} className="mini__item">
                      <span>{p.name}</span>
                      <span className="mini__meta">
                        {p.team} · {positions(p)}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="panel__note">No picks yet.</p>
            )}
          </section>

          <section className="panel">
            <div className="panel__head">
              <h2 className="panel__title">Intel</h2>
              <button className="button button--ghost" type="button" disabled={Boolean(busy)} onClick={() => void act("intel", () => api.runIntel())}>
                {busy === "intel" ? "Pulling…" : "Pull now"}
              </button>
            </div>
            {feed.length ? <IntelList facts={feed} lead /> : <p className="panel__note">No news yet. Sources are pulled every few minutes once a draft board exists.</p>}
          </section>
        </aside>
      </div>
    </section>
  );
}

function TakenSearch({
  players,
  ours,
  clockSlot,
  busy,
  currentPick,
  onPick,
}: {
  players: AvailablePlayer[];
  ours: boolean;
  clockSlot: number | null;
  busy: boolean;
  currentPick: number;
  onPick: (playerKey: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = useRef(false);

  const typed = query.trim();
  const matches = useMemo(() => {
    const q = typed.toLowerCase();
    if (!q) return [];
    return players.filter((p) => p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q)).slice(0, 8);
  }, [players, typed]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    pending.current = false;
  }, [currentPick, busy]);
  useEffect(() => {
    inputRef.current?.focus();
  }, [currentPick]);

  function choose(index: number, fromKeyboard: boolean) {
    const player = matches[index];
    if (!player || busy || pending.current) return;
    if (fromKeyboard && !query.trim()) return;
    pending.current = true;
    setQuery("");
    onPick(player.playerKey);
  }

  return (
    <div className="taken">
      <label className="taken__label" htmlFor="taken-search">
        {ours ? "Your pick. Search if you want someone else." : `Slot ${clockSlot ?? "—"} — who did they take?`}
      </label>
      <input
        id="taken-search"
        ref={inputRef}
        className="taken__input"
        placeholder="Type a player name, then Enter"
        value={query}
        disabled={busy}
        onChange={(e) => {
          pending.current = false;
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(matches.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(active, true);
          }
        }}
      />
      {typed && matches.length ? (
        <ul className="taken__list">
          {matches.map((player, index) => (
            <li key={player.playerKey}>
              <button
                type="button"
                className={index === active ? "taken__match taken__match--active" : "taken__match"}
                disabled={busy}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(index, false)}
              >
                <span className="taken__name">{player.name}</span>
                <span className="taken__meta">
                  {player.team || "—"} · {positions(player)}
                  {player.adp != null ? ` · ADP ${player.adp.toFixed(1)}` : ""}
                  {player.injuryStatus && player.injuryStatus !== "ACTIVE" ? ` · ${player.injuryStatus}` : ""}
                </span>
                <span className="taken__action">{pickAction(ours)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : typed ? (
        <p className="hint">No player matches.</p>
      ) : null}
    </div>
  );
}

function CandidateCard({
  candidate,
  rank,
  categories,
  punt,
  intel,
  busy,
  ours,
  playoff,
  onPick,
}: {
  candidate: DraftCandidate;
  rank: number;
  categories: Category[];
  punt: Category[];
  intel: IntelBullet[];
  busy: boolean;
  ours: boolean;
  playoff: DraftField["playoff"];
  onPick: () => void;
}) {
  const { player } = candidate;
  return (
    <li className="pick">
      <div className="pick__rank">{rank}</div>
      <div className="pick__body">
        <div className="pick__head">
          <span className="pick__name">{player.name}</span>
          <span className="roster__meta">
            {player.team} · {positions(player)} · ADP {player.adp != null ? player.adp.toFixed(1) : "—"}
          </span>
          <span className="pick__score" title={playoff ? "Chance of winning the title from here" : "Winning percentage against the average rival"}>
            {percent(playoff ? (candidate.titleOdds ?? 0) : candidate.winRate)}
          </span>
        </div>
        <CategoryBars scores={player.scores} line={player.line} games={player.gp} categories={categories} punt={punt} />
        <ul className="pick__reasons">
          {candidate.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <IntelList facts={intel} />
      </div>
      <div className="pick__actions">
        <button className={ours ? "button button--primary" : "button"} type="button" disabled={busy} onClick={onPick}>
          {pickAction(ours)}
        </button>
      </div>
    </li>
  );
}

function CommentaryCard({ block }: { block: NonNullable<DraftState["commentary"]> }) {
  const c = block.commentary;
  if (!c) {
    return block.pending ? <p className="banner">Writing a note on this pick…</p> : null;
  }
  return (
    <section className="note">
      <div className="note__head">
        <span className="note__label">On the clock</span>
        <strong>{c.pick}</strong>
      </div>
      <p className="note__text">{c.whyNow}</p>
      <p className="note__text">{c.puntImplication}</p>
      {c.risks.length ? (
        <ul className="note__risks">
          {c.risks.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      <p className="note__rationale">{c.rationale}</p>
    </section>
  );
}

function FieldPanel({ field, slotNames, numCategories }: { field: DraftField; slotNames: Record<number, string>; numCategories: number }) {
  const rivals = [...field.rivals].sort((a, b) => a.winPct - b.winPct);
  const favored = rivals.filter((r) => r.winPct > 0.5).length;
  const odds = (r: DraftField["rivals"][number]) =>
    field.scoring === "week" ? percent(r.winPct) : `${r.expectedCats.toFixed(1)}-${(numCategories - r.expectedCats).toFixed(1)}`;
  return (
    <section className="panel">
      <h2 className="panel__title">Field</h2>
      <p className="panel__note">
        {field.playoff
          ? `Played out, you win ${percent(field.winRate)} of categories, a ${percent(field.playoff.qualify)} chance of making the playoffs, and ${percent(field.playoff.weekWin)} of playoff weeks against the other teams in. Title odds ${percent(field.playoff.titleOdds)}.`
          : `Played out to the last pick, you win ${percent(field.winRate)} of ${unitOf(field)} and are favored against ${favored} of ${rivals.length} teams.`}
        {field.tilt > 0 ? ` This room drafts ${percent(field.tilt)} of the way from ADP toward Yahoo's rank.` : ""}
      </p>
      <ul className="rivals">
        {rivals.map((r) => (
          <li key={r.slot} className={r.winPct > 0.5 ? "rivals__item" : "rivals__item rivals__item--threat"}>
            <div className="rivals__head">
              <span className="rivals__name">{slotNames[r.slot] ?? `Slot ${r.slot}`}</span>
              <span className="rivals__odds">{odds(r)}</span>
            </div>
            <div className="rivals__meta">
              {r.leans.length ? `Punting ${r.leans.join(" + ")}` : r.players < 3 ? "Too early to read" : "No punt yet"}
            </div>
            <div className="rivals__meta">
              Ahead {r.ahead.join(", ") || "none"} · Behind {r.behind.join(", ") || "none"}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PlanPanel({ plan, busy, disabled, onWrite }: { plan: DraftPlan | null; busy: boolean; disabled: boolean; onWrite: () => void }) {
  return (
    <section className="panel">
      <div className="panel__head">
        <h2 className="panel__title">Draft plan</h2>
        <button className="button button--ghost" type="button" disabled={disabled} onClick={onWrite} title={disabled && !busy ? "Pick your slot and set LLM_MODEL" : ""}>
          {busy ? "Writing…" : plan ? "Rewrite" : "Write plan"}
        </button>
      </div>
      {plan ? (
        <div className="plan">
          <p className="plan__summary">{plan.summary}</p>
          <ul className="plan__builds">
            {plan.builds.map((b) => (
              <li key={b.buildId}>
                <strong>{b.buildId === "balanced" ? "Balanced" : b.buildId.replace("punt:", "Punt ").replaceAll("+", " + ")}</strong> · {b.why}
                {b.anchors.length ? <span className="plan__anchors"> Anchors: {b.anchors.join(", ")}</span> : null}
              </li>
            ))}
          </ul>
          <ol className="plan__rounds">
            {plan.rounds.map((r) => (
              <li key={r.round}>
                <span className="plan__round">
                  R{r.round} · pick {r.pick}
                </span>
                <span>{r.targets.map((t) => t.name).join(" › ")}</span>
                <span className="plan__fallback">Else: {r.fallback}</span>
              </li>
            ))}
          </ol>
          {plan.watchouts.length ? (
            <ul className="plan__watchouts">
              {plan.watchouts.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <p className="panel__note">Written {new Date(plan.generatedAt).toLocaleString()} for slot {plan.slot}.</p>
        </div>
      ) : (
        <p className="panel__note">Targets by round for your slot under the leading builds. Needs your slot and a configured model.</p>
      )}
    </section>
  );
}

function ReviewSection({ review, categories }: { review: DraftReview; categories: Category[] }) {
  return (
    <section className="review">
      <h2 className="draft__heading">Draft review</h2>
      <table className="roster">
        <thead>
          <tr>
            <th>Team</th>
            {categories.map((c) => (
              <th key={c}>{c}</th>
            ))}
            <th>Total</th>
            <th>You win</th>
          </tr>
        </thead>
        <tbody>
          {review.teams.map((t) => (
            <tr key={t.teamKey} className={t.isOurs ? "review__row review__row--ours" : "review__row"}>
              <td>{t.name}</td>
              {categories.map((c) => (
                <td key={c} className={t.strong.includes(c) ? "review__cell review__cell--strong" : "review__cell"}>
                  {t.scores[c].toFixed(1)}
                </td>
              ))}
              <td>{t.total.toFixed(1)}</td>
              <td>{t.winPct != null ? percent(t.winPct) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        Your category ranks:{" "}
        {categories.map((c) => `${c} #${review.ourRankByCategory[c]}`).join(" · ")}
        {review.followedRate != null ? ` · followed the board on ${Math.round(review.followedRate * 100)}% of graded picks` : ""}
      </p>
      <ul className="mini">
        {review.picks.map((p) => (
          <li key={p.pick} className="mini__item">
            <span>
              R{p.round} · {p.took}
            </span>
            <span className="mini__meta">{p.recommended ? (p.followed ? "as recommended" : `board said ${p.recommended}`) : "no recommendation stored"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
