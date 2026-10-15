import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { IntelList } from "../components/IntelList";

const POLL_MS = 8_000;

function buildLabel(build: BuildFit["build"]): string {
  return build.punt.length ? `Punt ${build.punt.join(" + ")}` : "Balanced";
}

function percent(x: number): string {
  return `${Math.round(x * 100)}%`;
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

  const load = useCallback(async () => {
    if (!id) return;
    const [meta, draft, intel] = await Promise.all([api.team(id), api.draft(id, showBoard), api.recentIntel(20)]);
    setTeam(meta.team);
    setState(draft);
    setFeed(intel.facts);
  }, [id, showBoard]);

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [load]);

  const polling = state?.draft.mode === "yahoo" && state.draft.status !== "done";
  const commentaryPending = Boolean(state?.commentary?.pending);
  useEffect(() => {
    if (polling || !commentaryPending) return;
    const timer = setTimeout(() => {
      load().catch((err: Error) => setError(err.message));
    }, 4_000);
    return () => clearTimeout(timer);
  }, [polling, commentaryPending, load]);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => {
      load().catch((err: Error) => setError(err.message));
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [polling, load]);

  async function act(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `${label} failed`);
    } finally {
      setBusy(null);
    }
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
  const lastSync = draft.lastSyncAt ? new Date(draft.lastSyncAt).toLocaleTimeString() : "never";

  return (
    <section className="draft">
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">{team.name} draft</h1>
          <p className="pagehead__sub">
            {team.leagueName} · {draft.numTeams} teams · {draft.rosterSize} rounds ·{" "}
            {draft.mode === "manual"
              ? "live draft"
              : draft.mode === "practice"
                ? "practice draft"
                : `Yahoo sync ${lastSync}`}
          </p>
        </div>
        {draft.mode === "manual" ? null : (
          <Link className="button button--ghost" to={`/teams/${team.id}`}>
            Team
          </Link>
        )}
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}

      <div className="toolbar">
        {draft.mode === "manual" && state.picks.length === 0 ? (
          <>
            <label className="toggle">
              Teams
              <select
                className="draft__slot"
                value={draft.numTeams}
                onChange={(e) => void act("size", () => api.patchDraft(team.id, { numTeams: Number(e.target.value) }))}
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
                onChange={(e) => void act("size", () => api.patchDraft(team.id, { rosterSize: Number(e.target.value) }))}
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
            onChange={(e) =>
              void act("slot", () => api.patchDraft(team.id, { draftPosition: e.target.value ? Number(e.target.value) : null }))
            }
          >
            <option value="">unknown</option>
            {Array.from({ length: draft.numTeams }, (_, i) => i + 1).map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </select>
        </label>
        <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void act("refresh", () => api.refreshProjections(team.id))}>
          {busy === "refresh" ? "Refreshing…" : "Refresh projections"}
        </button>
        {draft.mode === "practice" ? (
          <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void act("reset", () => api.resetDraft(team.id))}>
            End practice
          </button>
        ) : (
          <button
            className="button"
            type="button"
            disabled={Boolean(busy) || draft.draftPosition == null}
            title={draft.draftPosition == null ? "Pick your slot first" : ""}
            onClick={() => void act("practice", () => api.startPractice(team.id))}
          >
            Practice draft
          </button>
        )}
        <button className="button button--ghost" type="button" disabled={Boolean(busy) || !state.picks.length} onClick={() => void act("undo", () => api.undoDraftPick(team.id))}>
          Undo last pick
        </button>
        {draft.mode === "manual" ? (
          <button
            className="button button--ghost"
            type="button"
            disabled={Boolean(busy) || !state.picks.length}
            onClick={() => {
              if (!window.confirm("Clear every pick and start the board over?")) return;
              void act("reset", () => api.resetDraft(team.id));
            }}
          >
            Clear picks
          </button>
        ) : null}
      </div>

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
                  ? `Slot ${state.clockSlot} is on the clock. Set your slot so you know when you pick.`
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
              onPick={(playerKey) => void act("pick", () => api.draftPick(team.id, playerKey))}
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
                onPick={() => void act("pick", () => api.draftPick(team.id, c.player.playerKey))}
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
                <th>Win %</th>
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
                  <td>{percent(c.winRate)}</td>
                  <td>
                    <CategoryBars scores={c.player.scores} categories={state.categories} punt={puntOf} />
                  </td>
                  <td>{state.ourNextPick != null ? `${Math.round(c.survivalNext * 100)}%` : "—"}</td>
                  <td className="board__actions">
                    <button className="button" type="button" disabled={Boolean(busy)} onClick={() => void act("pick", () => api.draftPick(team.id, c.player.playerKey))}>
                      {state.onTheClock === "us" ? "Draft" : "Taken"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            {draft.mode === "manual"
              ? "Type the player another team just took and press Enter. When the clock says you are up, that same box drafts him for you."
              : draft.mode === "yahoo"
                ? "Picks sync from Yahoo every few seconds while the draft is live. Mark a pick by hand if Yahoo lags."
                : "Practice mode: other teams pick near ADP. Draft a player and the room fills in until you are up again."}
          </p>
        </div>

        <aside className="draft__side">
          {draft.status === "prep" && draft.mode === "yahoo" ? (
            <PlanPanel
              plan={draft.plan}
              busy={busy === "plan"}
              disabled={Boolean(busy) || draft.draftPosition == null}
              onWrite={() => void act("plan", () => api.writeDraftPlan(team.id))}
            />
          ) : null}
          <section className="panel">
            <h2 className="panel__title">Builds</h2>
            <ul className="builds">
              {leading.map(({ fit, weight }) => {
                const committed = draft.committedBuild === fit.build.id;
                return (
                  <li key={fit.build.id} className={committed ? "builds__item builds__item--committed" : "builds__item"}>
                    <div className="builds__head">
                      <span className="builds__name">{buildLabel(fit.build)}</span>
                      <span className="builds__weight">{Math.round(weight * 100)}%</span>
                    </div>
                    <div className="builds__meta">
                      wins {percent(fit.fit)} of weeks if drafted to the end
                    </div>
                    {fit.anchors.length ? (
                      <div className="builds__anchors">Rises: {fit.anchors.map((a) => a.name).join(", ")}</div>
                    ) : null}
                    <button
                      className={committed ? "button button--lock" : "button button--ghost"}
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void act("commit", () => api.patchDraft(team.id, { committedBuild: committed ? null : fit.build.id }))}
                    >
                      {committed ? "Committed" : "Commit"}
                    </button>
                  </li>
                );
              })}
            </ul>
            {recommendation.openSlots.length ? (
              <p className="panel__note">Open starting slots: {recommendation.openSlots.join(", ")}</p>
            ) : null}
          </section>

          <FieldPanel field={recommendation.field} slotNames={state.slotNames} />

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

          <section className="panel">
            <h2 className="panel__title">Picks ({state.picks.length}/{state.totalPicks})</h2>
            <ul className="mini">
              {[...state.picks].reverse().slice(0, 24).map((p) => (
                <li key={p.pick} className={p.isOurs ? "mini__item mini__item--ours" : "mini__item"}>
                  <span>
                    {p.pick}. {p.name}
                  </span>
                  <span className="mini__meta">
                    {draft.mode === "manual" ? `slot ${p.slot}` : p.source}
                    {p.team ? ` · ${p.team}` : ""}
                  </span>
                </li>
              ))}
            </ul>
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

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = q
      ? players.filter((p) => p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q))
      : players;
    return pool.slice(0, 8);
  }, [players, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (!busy) pending.current = false;
  }, [busy]);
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
        onChange={(e) => setQuery(e.target.value)}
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
      {matches.length ? (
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
                <span className="taken__action">{ours ? "Draft" : "Taken"}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">No player matches.</p>
      )}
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
  onPick,
}: {
  candidate: DraftCandidate;
  rank: number;
  categories: Category[];
  punt: Category[];
  intel: IntelBullet[];
  busy: boolean;
  ours: boolean;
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
          <span className="pick__score" title="Chance of winning a week against the average rival">
            {percent(candidate.winRate)}
          </span>
        </div>
        <CategoryBars scores={player.scores} categories={categories} punt={punt} />
        <ul className="pick__reasons">
          {candidate.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <IntelList facts={intel} />
      </div>
      <div className="pick__actions">
        <button className={ours ? "button button--primary" : "button"} type="button" disabled={busy} onClick={onPick}>
          {ours ? "Draft" : "Taken"}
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

function FieldPanel({ field, slotNames }: { field: DraftField; slotNames: Record<number, string> }) {
  const rivals = [...field.rivals].sort((a, b) => a.winProb - b.winProb);
  const favored = rivals.filter((r) => r.winProb > 0.5).length;
  return (
    <section className="panel">
      <h2 className="panel__title">Field</h2>
      <p className="panel__note">
        Played out to the last pick, you win {percent(field.winRate)} of weeks and are favored against {favored} of {rivals.length} teams.
      </p>
      <ul className="rivals">
        {rivals.map((r) => (
          <li key={r.slot} className={r.winProb > 0.5 ? "rivals__item" : "rivals__item rivals__item--threat"}>
            <div className="rivals__head">
              <span className="rivals__name">{slotNames[r.slot] ?? `Slot ${r.slot}`}</span>
              <span className="rivals__odds">{percent(r.winProb)}</span>
            </div>
            <div className="rivals__meta">
              {r.leans.length ? `Punting ${r.leans.join(" + ")}` : r.players < 3 ? "Too early to read" : "No punt yet"} · {r.expectedCats.toFixed(1)} cats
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
              <td>{t.winProb != null ? percent(t.winProb) : "—"}</td>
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
