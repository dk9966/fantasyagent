# Fantasy Agent

Always-on Yahoo Fantasy basketball manager. It sets lineups by itself. Add/drop and trades wait for you, except a high-bar waiver breakout against an unlocked player.

## What it does

- Signs users in with Yahoo.
- Discovers NBA teams and shows the roster.
- Every day (and again as news lands) fills legal lineup slots with players who have a game and are not out.
- Lets you lock keepers. Locked players are never dropped. Unlock the weaker ones if you want them available as drops.
- Scans waivers with a three-stage brain (see below). Normal finds go to the inbox. A breakout that clears the numeric gate, the add budget, and the model's judgment is claimed automatically when an unlocked drop exists.
- Watches live games. When a starter leaves, a regular is a late scratch, or a bench player is playing starter minutes, Grok searches X for why, and real role changes become inbox proposals with a phone push (see below).
- Suggests trades against other rosters. Locked players are not offered. You approve before Yahoo sees it.
- Runs a punt-aware draft board for 9-cat head-to-head snake drafts, synced to the Yahoo draft room (see below).
- Forecasts each player's season averages, games played, and injury risk, and updates them game by game once the season starts (see below).

Yahoo is the only platform in this version.

## How the draft brain works

Open a team and hit **Draft**. Before the draft the page is a prep tool; during it, a live board.

**Projections.** ESPN's 2026-27 projections and last season's actuals are pulled for the top 400 players and joined to Yahoo's player pool (preseason rank, ADP, eligible positions) by name and team. They blend 60/40 toward the projection, games played included, because projected games run optimistic for players who were hurt last season (`server/src/projections/blend.ts`). News can move a player's games and minutes within fixed bounds; nothing else touches the numbers.

**Value.** Every player gets a per-category score against the draftable pool: z-scores for counting stats, volume-weighted impact for FG% and FT%, turnovers flipped, then each scaled by that category's head-to-head variance fraction so noisy categories like steals count for less (`server/src/draft/value.ts`, after the G-score paper, arXiv 2307.02188). A game he misses counts as an empty box line, not an average one, so expected games carry their full weight.

**Injuries.** The market knows health news the projections don't. In the backtest, players we rank 30 or more spots above their ADP fell 14 games short of projection, against 4-7 for everyone else, and a longer games history did not explain the gap. So a player is never valued above the value at his market slot, and the difference comes off his expected games while his per-game profile stays intact (`server/src/draft/board.ts`). The brain can still take a player before his ADP for build fit, but never because it trusts his health more than the room does.

**The room.** Most rooms draft close to the host site's ADP or its preseason rank, so the rest of the draft can be forecast (`server/src/draft/field.ts`). Each player's expected pick starts at Yahoo's ADP and moves toward Yahoo's preseason rank as far as this room's rival picks show it drifts that way (a least-squares fit, shrunk toward ADP until about two rounds of picks are in). Each rival's roster so far is compared with the league's: a category one standard deviation below the mean, once a team has three players, reads as a punt (at most two). A team with a read punt takes the best fit among the next three expected picks; the rest take the next one. Playing the draft out this way turns any plan of ours into projected final rosters for every team.

**Matchups.** Each category's win chance against a rival is a normal on the gap between the two rosters' summed scores, with only week-to-week noise left once both rosters are known (`server/src/draft/matchup.ts`). The regular season counts every category toward the standings, and that record only has to finish in the top 8. Playoff weeks are won by taking more categories than the other team. The draft maximizes a mix of the two (`server/src/draft/playoff.ts`): half of it is the chance of making the bracket, and half is the chance of then winning all three playoff weeks. A punt helps when it wins those weeks without putting the seeding at risk.

**Punting.** Eighteen builds are evaluated at every pick: balanced, each single-category punt, and the pairings that reinforce each other (`server/src/draft/punt.ts`). A build's fit is that playoff mix after the draft is played out with us drafting to that build. Weights over builds come from a softmax on fit whose temperature falls by round: rounds 1-3 hedge, 4-7 lean, 8 onward commit. You can also commit a build by hand.

**The pick.** Every available player is scored by the playoff mix if we take him now and draft the leading builds from there, weighted by build. Near-ties go to the player less likely to survive to your next pick (a logistic on his expected pick). The early picks stay on that value. Over the last five picks, the worst category the build is not punting pulls the choice, so a balanced team does not drift into a hole it never chose, and a team with more games in the playoff weeks wins a tie. Each pick lists the categories it swings against the field, and the side panel lists every rival with its read punt, your chance against it, and the categories you lead and trail. Roster legality is enforced: when the picks you have left are needed for open starting slots, players who fill none sink (`server/src/draft/recommend.ts`). The reasoning behind this design is in `docs/efb-report.md`.

**Late fliers (off).** The last bench picks are spots that get streamed: a player who flops is dropped for the waiver wire, and one who breaks out stays. So in those rounds a player is worth his upside over the wire, not his projection, for every team in the forecast (`server/src/draft/breakout.ts`). His production is a multiple of his projection, normal with a mean that rises for younger players and for players whose projected minutes go up from last season. When the multiple falls below what the wire offers, he is dropped and 83% of the gap comes back. On the five backtest seasons (board slots 150-330, fitted in sample), this raises the correlation with realized value over the wire from 0.39 to 0.45. Pick reasons show his chance of beating the wire. Ages come from the stored forecasts; without them only the minutes change counts. It is off (`STREAMING_ROUNDS` is 0) because it lost in the backtest. In a 150-run A/B on seed 2 with three streaming rounds, the brain finished 6.09th against 5.51st and won 15 titles against 26. Its last three picks were worth 0.40 (±0.16) less, even after letting busts drop to the wire.

**Live sync.** While the draft is live the page pulls `draftresults` from Yahoo every few seconds. Yahoo can lag, so any pick can be marked by hand. Practice mode fills the other teams' picks near ADP so you can rehearse from your slot.

**Our league.** Without a Yahoo key, the local draft (where you type in every pick) uses our league's settings from `server/src/league.ts`: 16 teams, 9-cat head-to-head categories, PG/SG/G/SF/PF/F/C/C, three Util, four bench, and three IL. IL slots are not drafted, so that is 15 rounds. Weeks 1-19 seed an 8-team bracket played in weeks 20, 21, and 22. A playoff week goes to whoever wins more categories, a tie goes to the higher seed, and the remaining teams are reseeded. The backtest plays the same format.

**Intel.** A job pulls RotoWire's NBA feed, ESPN player notes for the top 200, Google News searches (site feeds plus one search per top-60 player a day), r/fantasybball, and a curated list of Bluesky beat writers (`server/src/intel/sources.json`). X is optional and pay-per-read, capped daily. If `LLM_MODEL_SMALL` is set, a model turns items into per-player facts with a kind, direction, and a bounded effect (games out, minutes shift, out for season). Without a model, items are matched to players by name and shown as headlines only.

**Commentary and plan.** With `LLM_MODEL` set, a model writes a short note on your upcoming pick when you are two picks away, citing stored facts, and can write a prep plan with targets by round for your slot. It explains; it never changes a value. Everything recommended is stored in `draft_recommendations`, and the post-draft review grades every team by category and shows where you followed or overrode the board.

## Backtesting the draft brain

The backtest replays the last five seasons (2021-22 through 2025-26) as if it were the night before each opener. Our seat drafts with the production brain in our league's format (16 teams, 15 rounds, 9-cat head-to-head snake, no IL). The other 15 seats draft near ADP, with noise that widens by round, and fill open starting slots late. Then the league plays 19 weeks with no adds or drops, seeds the top 8, and plays the three playoff weeks on the real schedule. Each day every team starts its best legal lineup from players who actually played, choosing starters by preseason value only. The regular season counts all nine categories. A playoff week goes to whoever wins more of them, and a tie goes to the higher seed. Every run is replayed with our seat drafting by ADP like everyone else, on the same seed and slot. The gap in playoff berths, and in titles, is the number to watch.

```bash
pnpm --filter server backtest:fetch                          # once: writes server/data/backtest/
pnpm --filter server backtest --seasons 2024,2026 --runs 10 --seed 1
```

Only information available before each season goes into the draft (`server/src/backtest/types.ts` keeps preseason inputs and actual results in separate types):

- **Projections:** Wayback Machine captures of FantasyPros' preseason projections (`server/src/backtest/seasons.ts`). FantasyPros publishes FG% and FT% but not attempts, so attempts are solved from projected points. ESPN's stored projections for past seasons were revised during the season, so they are never used.
- **Prior season:** the previous season's ESPN averages, blended with the projection exactly as in production.
- **ADP:** ESPN's ADP, or the FantasyPros capture for 2025-26, where ESPN has since reset its numbers. It is turned into a market rank because ESPN's 10-team ADP bunches up near 140.
- **Missing players:** a player the projections leave out is treated as out for the season. The notable omissions (Tatum 2025-26, Bridges 2022-23) were already ruled out before opening night.
- **Coverage rule:** a season runs only if at least 90% of the drafted players in the board's pool (the top 276 at 16 x 15) have an archived projection. ESPN's ADP reaches about 190-210 players deep; past that, players are ranked by projection. All five seasons currently pass, at 92-99%.

Current result (seed 1, 10 runs a season, rivals drafting near ADP): the brain finishes 5.5th of 16 against 7.8th drafting by ADP, better in 30 of 50 runs and worse in 16. It makes the playoffs in 36 of 50 and wins the title in 10. Drafting by ADP makes it in 26 and wins 5. It stays balanced in 28 drafts and punts in the other 22, most often free throws or field goal percentage.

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

## Draft prep board

The Prep page is a per-player breakdown for our league (`server/src/league.ts`), built from Yahoo's own season projections. Yahoo's public read API (`pub-api-ro`) serves the player pool, ADP, preseason rank, `season_projected` stats, and last season's line without an app key (`server/src/prep/yahoo.ts`). Yahoo does not project minutes, so minutes come from ESPN's projection, then last season.

Each player's line moves in two steps (`server/src/prep/board.ts`):

- **News.** Subagents researched every player on the board (news sites and r/fantasybball) and wrote a summary, sources, and a bounded change to games and per-game production that Yahoo has not priced in (`server/data/prep/news/batch-*.json`). Changes count in full at high confidence, three quarters at medium, half at low.
- **Team budgets.** A team has 240 minutes a night and only so many shots, free throws, rebounds, and assists. Every projection set runs over in total, so a team is only crowded relative to the median team. A crowded rotation gives back minutes from the bench first; then any shared stat whose season total runs past what the team produced last season (half-way to the league average) is trimmed for everyone in proportion, splitting the excess between projection and budget. Budgets are ceilings: a team with room gains nothing, since that room usually belongs to players nobody projected. Steals and blocks are individual skill and have no budget (`server/src/prep/team.ts`).

Value is the draft brain's (G-lite scores against the drafted pool, missed games as empty box lines). The board keeps every player inside the drafted pool plus 15% (16 teams x 15 rounds x 1.15 = 276) on either our value or the market; the rest are left off. The page filters by team, position, and ADP range (Yahoo ADP stops near pick 125 because it comes from 12-team leagues, so Yahoo's rank fills in after that).

```bash
pnpm --filter server prep            # rebuild from saved sources and the news files
pnpm --filter server prep --fetch    # pull Yahoo, ESPN, and team stats again first
```

## How add/drop decisions are made

For each add candidate the scan builds a dossier: Yahoo season / last-month / last-week stats, the last five ESPN box scores with minutes, recent news and RotoWire notes, which teammates are hurt, and how many usable games the player has left this fantasy week. The same is built for the weakest unlocked player on your roster.

Deterministic math turns that into numbers (`server/src/waivers/value.ts`): a per-game projection that blends recent windows and bumps for a real role change, usable games given your lineup's open slots each day, and the week and rest-of-season gain of the swap. Category leagues use weighted z-scores against the league pool instead of fantasy points.

An add-budget rule (`server/src/waivers/budget.ts`) decides whether that gain is worth one of this week's limited adds today: spend on +2 usable games or a role change, hold the last add until late in the week, and only spend on role changes during trade-deadline week.

When `XAI_API_KEY` is set, Grok reads that dossier and decides the move (`server/src/waivers/judge.ts`). It names the play: a long-term add, a stream for this week, or an injury replacement, and whether that is worth one of the week's adds today (often 4). The projections and the add-budget line are facts it has to use, not a script. A stream always waits in the inbox. Auto-claim still needs the breakout gate, the budget, and a confident long-term add or injury fill. With no Grok key, `LLM_MODEL` does the same job, and with neither set the numeric brain decides alone. A week with no adds left is a pass either way.

Every decision, including passes, is stored in `waiver_decisions` with the full dossier. A nightly job back-fills what the add and the drop actually did a week later so you can check whether the brain is any good.

## Live game watcher

In a first-come, first-served league the add goes to whoever reacts first, so the server watches games as they happen. On startup it downloads the season schedule from ESPN: every published game and its tip time (`server/src/nba/schedule.ts`). That copy refreshes every six hours, so a postponement or a newly dated NBA Cup game moves the next wake-up. While any game is in progress it reads ESPN's live box scores every minute (`server/src/live/watch.ts`). Between games it sleeps until the next tip, including one that starts after midnight. If the schedule cannot be loaded it falls back to today's scoreboard and checks again in an hour. Once the season has no games left it looks again the next day. The box score gives the numbers; code decides what is unusual (`server/src/live/triggers.ts`):

- **Exit.** A starter with at least 4 minutes has not played for 10 game minutes. A normal rest is 6 to 8.
- **Scratch.** A player who logged 20+ minutes in a game this week is out tonight for a reason other than a coach's decision.
- **Surge.** A bench player is on a 30-minute pace after 18 game minutes.

Blowouts (20+ points after 30 minutes) and ejections are ignored, and each moment fires once per game.

Before it spends a lookup, it checks the player against your league (`server/src/live/board.ts`): every roster, refreshed every half hour, and every free agent, paged through in full. A moment only goes to Grok when that player is on a roster or on the wire. Your own player's injury is looked up first, then an opponent's, then a wire player. Players in neither list are ignored, so a random NBA game nobody in the league drafted does not cost a lookup.

Each of those moments gets one Grok call with X search (`server/src/live/lookup.ts`): why did this happen, will it last past tonight, and who gets the minutes. Only a lasting change with confidence of at least 0.5 goes further. The teammates Grok names are adds only when they are on the wire; someone an opponent already rostered is skipped, and the push says which team owns the injured player. If the injured player is yours, he is the suggested drop. If he left and nobody useful is on the wire, you still get a push that he left. The reported role change bumps the add's projection before his minutes show it, and the judge sees what X said. Live finds always go to the inbox, never auto-claimed. A live add/drop is an urgent phone alert, and an injury or your own player leaving is a high-priority one, when `NTFY_URL` is set (see below).

From 10am through 11pm Eastern, including between games, the ESPN injury report is read every 10 minutes and saved for anyone on a roster or the wire. A new out or doubtful on a roster is pushed to your phone. Grok then checks only the NBA official injury report, ESPN, and RotoWire for who takes the minutes. Fan posts are not a source for that lookup. A lasting, confident replacement becomes an inbox add/drop the same way a live find does. On the same cadence the note feeds (RotoWire, and the other news sources) are pulled while games, drafts, or forecasts are on, so a role or injury note is there when a move gets judged.

Findings are also saved as news items, so the draft and forecast boards see them. Lookups cost about $0.15 each (X search is $5 per 1,000 posts fetched) and stop at `LIVE_DAILY_LOOKUP_CAP`, 15 by default.

When a game goes final, the watcher writes one file from the box score:

```
server/data/games/2026-10-19/NYK-at-BOS.md
```

The file is the result, who left early or played heavy minutes off the bench, who sat out, the full lines, how your roster and the wire did in that game, and what the live lookup found. It does not call a model, so every game on the slate gets one, including a slate the server missed if it is up the next day. `server/data` is not committed. A box that is not up yet is retried for a few minutes.

## Phone notifications

Add and drop suggestions reach your phone through [ntfy](https://ntfy.sh), as a lock-screen notification. Tapping it opens this app.

1. Install the ntfy app (App Store or Play Store).
2. Subscribe to a long random topic. The topic is the password, so do not share it. Set `NTFY_URL=https://ntfy.sh/that-topic` in `.env`.
3. Allow notifications, including Time-Sensitive. In the ntfy app, turn on Critical Alerts as well if an add/drop should sound while the phone is on silent. Urgent is the priority those alerts use.
4. Leave the server running while games are on. The watcher lives in that process.

While a game is on, a lasting role change becomes an inbox proposal titled `Add Player, drop Player`. An out or doubtful player on a roster alerts the same way, at high priority. A daily waiver scan still notifies, at normal priority.

## Local setup

1. Apply for Fantasy Sports API access at https://sports.yahoo.com/developer/access/ and wait for approval. Yahoo currently grants read access only, so lineup changes, adds/drops, and trades are proposed in the app but cannot be submitted to Yahoo.
   Redirect URI: `https://localhost:3000/auth/yahoo/callback`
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

Open https://localhost:3000 and continue with Yahoo. The first visit warns about the local certificate; proceed, and Yahoo can redirect back.

Leave this process running through the season. On a Mac it asks the system not to idle-sleep while it is up, so a late tip still gets watched after you go to bed. The screen can turn off. Leave the lid open and keep the machine plugged in. Closing the lid puts the Mac to sleep, and the server pauses until the lid is open again.

## Environment

| Variable | Purpose |
| --- | --- |
| `YAHOO_CLIENT_ID` / `YAHOO_CLIENT_SECRET` | Yahoo app credentials |
| `YAHOO_REDIRECT_URI` | Must match the developer portal |
| `PUBLIC_CLIENT_URL` | Where to send the browser after login (`https://localhost:3000`) |
| `DATABASE_URL` | Postgres |
| `SESSION_SECRET` | Session cookie |
| `TOKEN_ENCRYPTION_KEY` | Encrypts Yahoo refresh tokens at rest |
| `LLM_MODEL` | `provider/model-id` for the add/drop judge, draft commentary, and the draft plan, e.g. `anthropic/claude-haiku-4-5` or `openai/gpt-5-mini`. Empty runs the numeric brain alone |
| `LLM_MODEL_SMALL` | Cheaper model for news extraction. Falls back to `LLM_MODEL` |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `XAI_API_KEY` | Key for whichever provider the models name. `XAI_API_KEY` also turns on the live watcher |
| `LIVE_MODEL` | Grok model for live lookups, default `grok-4.3` |
| `LIVE_DAILY_LOOKUP_CAP` | Live lookups per slate, default `15` (about $2.25) |
| `NTFY_URL` | ntfy topic URL. Urgent phone alerts for live add/drop suggestions. Empty disables them |
| `X_BEARER_TOKEN` / `X_LIST_ID` / `X_DAILY_READ_CAP` | Optional X intel from one curated list, pay-per-read, stopped at the daily cap |
| `PORT` | Server port, default `3000` |

## Production (Fly.io)

This process must stay up. Do not scale to zero. The scheduler runs inside the server, and its jobs cover nearly the whole day: live games whenever they are on, waiver scans around midnight and late morning, outcome backfill at 4am, forecasts at 6am, and lineups in the morning and evening.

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
