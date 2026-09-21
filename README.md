# Fantasy Agent

Always-on Yahoo Fantasy basketball manager. It sets lineups by itself. Add/drop and trades wait for you, except a high-bar waiver breakout against an unlocked player.

## What it does

- Signs users in with Yahoo.
- Discovers NBA teams and shows the roster.
- Every day (and again as news lands) fills legal lineup slots with players who have a game and are not out.
- Lets you lock keepers. Locked players are never dropped. Unlock the weaker ones if you want them available as drops.
- Scans waivers with a three-stage brain (see below). Normal finds go to the inbox. A breakout that clears the numeric gate, the add budget, and the model's judgment is claimed automatically when an unlocked drop exists.
- Suggests trades against other rosters. Locked players are not offered. You approve before Yahoo sees it.
- Runs a punt-aware draft board for 9-cat head-to-head snake drafts, synced to the Yahoo draft room (see below).

Yahoo is the only platform in this version.

## How the draft brain works

Open a team and hit **Draft**. Before the draft the page is a prep tool; during it, a live board.

**Projections.** ESPN's 2026-27 projections and last season's actuals are pulled for the top 400 players and joined to Yahoo's player pool (preseason rank, ADP, eligible positions) by name and team. They blend 60/40 toward the projection (`server/src/projections/blend.ts`). News can move a player's games and minutes within fixed bounds; nothing else touches the numbers.

**Value.** Every player gets a per-category score against the draftable pool: z-scores for counting stats, volume-weighted impact for FG% and FT%, turnovers flipped, then each scaled by that category's head-to-head variance fraction so noisy categories like steals count for less (`server/src/draft/value.ts`, after the G-score paper, arXiv 2307.02188).

**Punting.** About fifteen builds are evaluated at every pick: balanced, each single-category punt, and the pairings that reinforce each other (`server/src/draft/punt.ts`). A build's fit is what your roster already has in the surviving categories plus a greedy simulation of your remaining picks against players likely to reach them, minus a penalty per punted category. Weights over builds come from a softmax whose temperature falls by round: rounds 1-3 hedge, 4-7 lean, 8 onward commit. You can also commit a build by hand. A player's score is his build-weighted value.

**The pick.** Candidates are ranked by score; near-ties go to the player less likely to survive to your next pick (a logistic on ADP). Roster legality is enforced: when the picks you have left are needed for open starting slots, players who fill none sink (`server/src/draft/recommend.ts`).

**Live sync.** While the draft is live the page pulls `draftresults` from Yahoo every few seconds. Yahoo can lag, so any pick can be marked by hand. Practice mode fills the other teams' picks near ADP so you can rehearse from your slot.

**Intel.** A job pulls RotoWire's NBA feed, ESPN player notes for the top 200, Google News searches (site feeds plus one search per top-60 player a day), r/fantasybball, and a curated list of Bluesky beat writers (`server/src/intel/sources.json`). X is optional and pay-per-read, capped daily. If `LLM_MODEL_SMALL` is set, a model turns items into per-player facts with a kind, direction, and a bounded effect (games out, minutes shift, out for season). Without a model, items are matched to players by name and shown as headlines only.

**Commentary and plan.** With `LLM_MODEL` set, a model writes a short note on your upcoming pick when you are two picks away, citing stored facts, and can write a prep plan with targets by round for your slot. It explains; it never changes a value. Everything recommended is stored in `draft_recommendations`, and the post-draft review grades every team by category and shows where you followed or overrode the board.

## How add/drop decisions are made

For each add candidate the scan builds a dossier: Yahoo season / last-month / last-week stats, the last five ESPN box scores with minutes, recent news and RotoWire notes, which teammates are hurt, and how many usable games the player has left this fantasy week. The same is built for the weakest unlocked player on your roster.

Deterministic math turns that into numbers (`server/src/waivers/value.ts`): a per-game projection that blends recent windows and bumps for a real role change, usable games given your lineup's open slots each day, and the week and rest-of-season gain of the swap. Category leagues use weighted z-scores against the league pool instead of fantasy points.

An add-budget rule (`server/src/waivers/budget.ts`) decides whether that gain is worth one of this week's limited adds today: spend on +2 usable games or a role change, hold the last add until late in the week, and only spend on role changes during trade-deadline week.

If `LLM_MODEL` is set, a model reads the dossier and returns a structured verdict with confidence, evidence, risks, and a two-sentence rationale (`server/src/waivers/judge.ts`). The model can demote a move but never promote it past the numeric gate. Auto-execution needs all three: gate, budget, and judge.

Every decision, including passes, is stored in `waiver_decisions` with the full dossier. A nightly job back-fills what the add and the drop actually did a week later so you can check whether the brain is any good.

## Local setup

1. Create a Yahoo developer app with Fantasy Sports **Read/Write**.
   Portal: https://sports.yahoo.com/developer/
   Redirect URI: `http://localhost:3000/auth/yahoo/callback`
   Scope: `fspt-w`

2. Copy env and fill secrets:

```bash
cp .env.example .env
```

3. Start Postgres and install:

Postgres is published on localhost port 5433 so it does not collide with an existing local database.

```bash
docker compose up -d postgres
cp .env.example .env
pnpm run setup
```

`pnpm run setup` installs workspace packages and runs database migrations. It is not `pnpm setup`.

4. Run the app:

```bash
pnpm dev
```

Open http://localhost:5173 and continue with Yahoo. The API is on http://localhost:3000.

## Environment

| Variable | Purpose |
| --- | --- |
| `YAHOO_CLIENT_ID` / `YAHOO_CLIENT_SECRET` | Yahoo app credentials |
| `YAHOO_REDIRECT_URI` | Must match the developer portal |
| `PUBLIC_CLIENT_URL` | Where to send the browser after login (`http://localhost:5173` in dev) |
| `DATABASE_URL` | Postgres |
| `SESSION_SECRET` | Session cookie |
| `TOKEN_ENCRYPTION_KEY` | Encrypts Yahoo refresh tokens at rest |
| `LLM_MODEL` | `provider/model-id` for the add/drop judge, draft commentary, and the draft plan, e.g. `anthropic/claude-haiku-4-5` or `openai/gpt-5-mini`. Empty runs the numeric brain alone |
| `LLM_MODEL_SMALL` | Cheaper model for news extraction. Falls back to `LLM_MODEL` |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | Key for whichever provider the models name |
| `X_BEARER_TOKEN` / `X_LIST_ID` / `X_DAILY_READ_CAP` | Optional X intel from one curated list, pay-per-read, stopped at the daily cap |
| `PORT` | Server port, default `3000` |

## Production (Fly.io)

This process must stay up. Do not scale to zero.

```bash
fly postgres create
fly launch --no-deploy
fly secrets set YAHOO_CLIENT_ID=... YAHOO_CLIENT_SECRET=... YAHOO_REDIRECT_URI=https://YOUR_APP.fly.dev/auth/yahoo/callback PUBLIC_CLIENT_URL=https://YOUR_APP.fly.dev DATABASE_URL=... SESSION_SECRET=... TOKEN_ENCRYPTION_KEY=...
fly deploy
```

Add the production callback URL to the Yahoo app. `fly.toml` keeps `min_machines_running = 1` and `auto_stop_machines = "off"`.

## Tests

```bash
pnpm test
```

Lineup assignment, the breakout gate, value math, the add-budget policy, the decision merge, the LLM judge (mock model), and Yahoo JSON/XML helpers are covered without live Yahoo credentials or an LLM key. So is the draft brain: category scores and the projection blend, punt builds and weights, snake order, recommendations and roster legality, feed parsing and name matching, intel folding, and the commentary, plan, and review (mock model).
