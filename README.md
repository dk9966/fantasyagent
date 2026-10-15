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
- Forecasts each player's season averages, games played, and injury risk, and updates them game by game once the season starts (see below).

Yahoo is the only platform in this version.

## How the draft brain works

Open a team and hit **Draft**. Before the draft the page is a prep tool; during it, a live board.

**Projections.** ESPN's 2026-27 projections and last season's actuals are pulled for the top 400 players and joined to Yahoo's player pool (preseason rank, ADP, eligible positions) by name and team. They blend 60/40 toward the projection, games played included, because projected games run optimistic for players who were hurt last season (`server/src/projections/blend.ts`). News can move a player's games and minutes within fixed bounds; nothing else touches the numbers.

**Value.** Every player gets a per-category score against the draftable pool: z-scores for counting stats, volume-weighted impact for FG% and FT%, turnovers flipped, then each scaled by that category's head-to-head variance fraction so noisy categories like steals count for less (`server/src/draft/value.ts`, after the G-score paper, arXiv 2307.02188). A game he misses counts as an empty box line, not an average one, so expected games carry their full weight.

**Injuries.** The market knows health news the projections don't. In the backtest, players we rank 30 or more spots above their ADP fell 14 games short of projection, against 4-7 for everyone else, and a longer games history did not explain the gap. So a player is never valued above the value at his market slot, and the difference comes off his expected games while his per-game profile stays intact (`server/src/draft/board.ts`). The brain can still take a player before his ADP for build fit, but never because it trusts his health more than the room does.

**The room.** Most rooms draft close to the host site's ADP, so the rest of the draft can be forecast (`server/src/draft/field.ts`). Each rival's roster so far is compared with the league's: a category one standard deviation below the mean, once a team has three players, reads as a punt (at most two). A team with a read punt takes the best fit among the top three players left on ADP; the rest take the next player on ADP. Playing the draft out this way turns any plan of ours into projected final rosters for all twelve teams.

**Matchups.** A week is won by taking more than half the categories, so 5 of 9. Each category's win chance against a rival is a normal on the gap between the two rosters' summed scores, with only week-to-week noise left once both rosters are known; the categories combine into a chance of winning the week (`server/src/draft/matchup.ts`). The number the brain maximizes is the mean of that chance across every rival: punting a category only helps if the categories you keep beat the teams you actually face.

**Punting.** Eighteen builds are evaluated at every pick: balanced, each single-category punt, and the pairings that reinforce each other (`server/src/draft/punt.ts`). A build's fit is the weekly win rate after the draft is played out with us drafting to that build. Weights over builds come from a softmax on fit whose temperature falls by round: rounds 1-3 hedge, 4-7 lean, 8 onward commit. You can also commit a build by hand.

**The pick.** Every available player is scored by our win rate if we take him now and draft the leading builds from there, weighted by build. Near-ties go to the player less likely to survive to your next pick (a logistic on ADP). Each pick lists the categories it swings against the field, and the side panel lists every rival with its read punt, your chance against it, and the categories you lead and trail. Roster legality is enforced: when the picks you have left are needed for open starting slots, players who fill none sink (`server/src/draft/recommend.ts`). The reasoning behind this design is in `docs/efb-report.md`.

**Live sync.** While the draft is live the page pulls `draftresults` from Yahoo every few seconds. Yahoo can lag, so any pick can be marked by hand. Practice mode fills the other teams' picks near ADP so you can rehearse from your slot.

**Intel.** A job pulls RotoWire's NBA feed, ESPN player notes for the top 200, Google News searches (site feeds plus one search per top-60 player a day), r/fantasybball, and a curated list of Bluesky beat writers (`server/src/intel/sources.json`). X is optional and pay-per-read, capped daily. If `LLM_MODEL_SMALL` is set, a model turns items into per-player facts with a kind, direction, and a bounded effect (games out, minutes shift, out for season). Without a model, items are matched to players by name and shown as headlines only.

**Commentary and plan.** With `LLM_MODEL` set, a model writes a short note on your upcoming pick when you are two picks away, citing stored facts, and can write a prep plan with targets by round for your slot. It explains; it never changes a value. Everything recommended is stored in `draft_recommendations`, and the post-draft review grades every team by category and shows where you followed or overrode the board.

## Backtesting the draft brain

The backtest replays the last five seasons (2021-22 through 2025-26) as if it were the night before each opener. Our seat drafts with the production brain in a 12-team, 9-cat head-to-head snake draft. The other 11 seats draft near ADP, with noise that widens by round, and fill open starting slots late. Then the league plays 20 weeks with no adds or drops. Each day every team starts its best legal lineup from players who actually played, choosing starters by preseason value only. Each week is scored on real box scores, all nine categories head to head. Every run is replayed with our seat drafting by ADP like everyone else, on the same seed and slot. The gap between the two finishes is the number to watch.

```bash
pnpm --filter server backtest:fetch                          # once: writes server/data/backtest/
pnpm --filter server backtest --seasons 2024,2026 --runs 10 --seed 1
```

Only information available before each season goes into the draft (`server/src/backtest/types.ts` keeps preseason inputs and actual results in separate types):

- **Projections:** Wayback Machine captures of FantasyPros' preseason projections (`server/src/backtest/seasons.ts`). FantasyPros publishes FG% and FT% but not attempts, so attempts are solved from projected points. ESPN's stored projections for past seasons were revised during the season, so they are never used.
- **Prior season:** the previous season's ESPN averages, blended with the projection exactly as in production.
- **ADP:** ESPN's ADP, or the FantasyPros capture for 2025-26, where ESPN has since reset its numbers. It is turned into a market rank because ESPN's 10-team ADP bunches up near 140.
- **Missing players:** a player the projections leave out is treated as out for the season. The notable omissions (Tatum 2025-26, Bridges 2022-23) were already ruled out before opening night.
- **Coverage rule:** a season runs only if at least 90% of its top 180 drafted players have an archived projection. All five seasons currently pass, at 95-99%.

Current result (seed 1, 10 runs a season): the brain averages 4.2nd of 12 against 6.5th drafting by ADP, finishing better in 33 of 50 runs and worse in 11. Seeds 2-5 range from 4.3 to 4.6.

Known limits: eligible positions come from ESPN's data for that season, so they may include positions players gained during it. Opponents do not punt. With no adds or drops, games lost to injury cannot be replaced, so durability matters more here than in a real league.

## Forecast

The Forecast page starts from the FantasyPros consensus projection and corrects it only where five past seasons show it misses in a predictable direction. The biggest signal is the draft market: a player drafted much later than his projection says ends up worse and plays fewer games, and one drafted earlier beats it. Age is the second (young players beat projections, players near 30 fall short). Preseason headlines are searched on Google News and scored by word lists; only the share of injury headlines helped in the backtest, and only for games and injury risk. Every player gets expected games and the chance he misses 20 or more.

Once the season starts, the games he has played are padded with his preseason line. The padding is a fitted number of games per stat: about 10 for minutes and shot attempts, which settle fast, and 40 for steals. A player on a new team, a rookie, or one with a credible role-change report gets half the padding, so his own games count for more. Injury news from the intel pipeline takes known absences off his games. A snapshot is stored every day.

```bash
pnpm --filter server forecast:fetch [--news]   # once: per-season inputs (and headlines) into server/data/backtest/
pnpm --filter server forecast:fit              # writes server/src/forecast/model.json
pnpm --filter server forecast:backtest         # leave-one-season-out report against the consensus
```

Each season is scored by a model fit on the other four. Against the consensus, drafted players: points error -4.4%, rebounds -3.4%, assists -2.2%, steals and blocks even. Games error 13.1 to 12.2 (the consensus overshoots by 10.5 games; ours by 0.1). Injury risk Brier score 0.226 against 0.249 for one flat rate. In season, after 10 games, rest-of-season points error is 1.96 against 2.32 for the consensus and 2.56 for the season-to-date average. Details and the ablation are in `docs/forecast-plan.md`.

## How add/drop decisions are made

For each add candidate the scan builds a dossier: Yahoo season / last-month / last-week stats, the last five ESPN box scores with minutes, recent news and RotoWire notes, which teammates are hurt, and how many usable games the player has left this fantasy week. The same is built for the weakest unlocked player on your roster.

Deterministic math turns that into numbers (`server/src/waivers/value.ts`): a per-game projection that blends recent windows and bumps for a real role change, usable games given your lineup's open slots each day, and the week and rest-of-season gain of the swap. Category leagues use weighted z-scores against the league pool instead of fantasy points.

An add-budget rule (`server/src/waivers/budget.ts`) decides whether that gain is worth one of this week's limited adds today: spend on +2 usable games or a role change, hold the last add until late in the week, and only spend on role changes during trade-deadline week.

If `LLM_MODEL` is set, a model reads the dossier and returns a structured verdict with confidence, evidence, risks, and a two-sentence rationale (`server/src/waivers/judge.ts`). The model can demote a move but never promote it past the numeric gate. Auto-execution needs all three: gate, budget, and judge.

Every decision, including passes, is stored in `waiver_decisions` with the full dossier. A nightly job back-fills what the add and the drop actually did a week later so you can check whether the brain is any good.

## Local setup

1. Apply for Fantasy Sports API access at https://sports.yahoo.com/developer/access/ and wait for approval. Yahoo currently grants read access only, so lineup changes, adds/drops, and trades are proposed in the app but cannot be submitted to Yahoo.
   Redirect URI: `http://localhost:3000/auth/yahoo/callback`
   Scope: `fspt-r` (change to `fspt-w` in `server/src/yahoo/client.ts` only if Yahoo grants write access)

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

Lineup assignment, the breakout gate, value math, the add-budget policy, the decision merge, the LLM judge (mock model), and Yahoo JSON/XML helpers are covered without live Yahoo credentials or an LLM key. So is the draft brain: category scores and the projection blend, punt builds and weights, matchup odds, the room forecast and punt reads, snake order, recommendations and roster legality, feed parsing and name matching, intel folding, and the commentary, plan, and review (mock model). The backtest's weeks, schedule, matchup scoring, standings, lineups, draft legality and determinism, and archive parsers are covered too.
