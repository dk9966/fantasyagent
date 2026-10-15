# Forecast: season-average projections and injury risk

## The story

Preseason projections from the big sites are good. Across 2021-22 to 2025-26, the FantasyPros consensus misses a drafted player's points by about 2.2 a game. Nobody beats that by inventing a new projection from scratch. So we keep the consensus number as the anchor and only correct it where five seasons of history show it is wrong in a predictable direction.

History shows four such places. Players who changed teams get too many minutes. Rookies and players under 23 get too few points; players over 29 get too many minutes. The biggest is the draft market. When a player goes much later in drafts than his projection says he should, he ends up worse than projected and plays fewer games; when he goes earlier, he beats it. The market is the crowd's read on camp reports, injuries, and coaching talk, and it is the one piece of sentiment we can backtest for free. Headlines are the other half: Google News can be searched by date, so we can score what the news said about each player before past seasons and check whether it adds anything over the market.

Games played is the biggest single error. Projections expect 72 games from a drafted player, who then plays 61. Injuries are mostly random, so we don't predict a games number with false precision. Instead each player gets an expected games figure and an injury risk: the chance he misses 20 or more games, calibrated on past seasons.

Once the season starts, every game is evidence. The update "pads" what a player has done so far with a fixed number of games of his preseason projection (the padding method used in published NBA stabilization work). Minutes and shot attempts settle quickly, so they get about 7-10 games of padding; steals are noisy, so they get about 40-50. We fit each padding from past seasons. News moves this in two bounded ways. Injury news moves games, never per-game stats. A credible role change (new starter, rotation cut) means the old projection describes a different job, so its padding shrinks and the new games count for more.

Every claim is backtested. Each season is scored by a model fit on the other four, so the scored season is never in its own training data, and the result is always compared with the plain consensus projection.

## Measured starting point (before any modeling)

From `server/scratch` analysis, drafted players (market rank <= 150), 5 seasons:

| | Points MAE | Minutes MAE | Games MAE |
| --- | --- | --- | --- |
| FantasyPros consensus | 2.20 | 2.54 | 13.1 |
| Draft blend (60% projection, 40% last season) | 2.27 | 2.49 | - |

- The draft's 60/40 blend with last season is worse than the plain projection for points. 80/20 is about even; 100/0 is best for points.
- Team changers: minutes bias -0.84. Rookies: minutes +0.68, points +0.71. A third of rookies miss minutes by more than 4.
- Market vs projection rank gap is monotonic in points, minutes, and games short.
- Age: points residual +1.2 under 23, -0.6 to -0.8 at 29 and over.
- In-season, after 10 games, padding cuts points MAE from 2.30 to 1.97 for the rest of the season.
- Minutes times per-minute rates matched padding each stat directly to the third decimal, so the simpler direct form is used.

## Phases

### Phase 1: model and backtest (server only)

- `server/src/forecast/history.ts` + `forecast:fetch`: per-season context for every pool player (birth date, team before and at projection time, games in the three prior seasons, projection rank, market rank). Written next to the draft backtest data.
- `regression.ts`: weighted ridge least squares and logistic regression. Pure.
- `features.ts`: the few features above, named, so every correction can be explained.
- `preseason.ts`: corrected per-game line, expected games, injury risk, and the reasons.
- `inseason.ts`: padding update for per-game stats and availability.
- `fit.ts` + `forecast:fit`: fits on all seasons and writes `model.json` (checked in).
- `backtest.ts` + `forecast:backtest`: leave-one-season-out report against the consensus baseline: per-stat MAE, games MAE, injury risk calibration and Brier score, and in-season checkpoints after 0, 3, 5, 10, 20 games.

### Phase 2: headline sentiment

- Historical: one date-bounded Google News search per drafted player per season (the 5 weeks before opening night). Headlines are scored by an NBA word list (injury, role up, role down).
- Added to the preseason model as a feature only if leave-one-season-out shows it helps beyond the market gap.
- Live: reuse `intel_items` and `player_intel` from the draft intel pipeline instead of a second scraper.

### Phase 3: live service and UI

- Baseline: FantasyPros consensus live page, the same source the model was trained on. ESPN as fallback. Yahoo's API has no player projections (only an internal endpoint behind a browser login), so Yahoo ADP is used for the market rank.
- `player_forecasts` table with a daily snapshot per player, so the in-season updates and news effects can be scored against what really happened, going forward.
- Daily job: pull games, fold news, update, snapshot.
- API route plus a Forecast page: consensus vs ours, injury risk, the reasons, and how the line moved since opening night.

## Progress

- [x] Measured the baseline and the catalysts (above).
- [x] Phase 1 (results below)
- [x] Phase 2 (results below): tone did not help per-game lines; injury-headline share kept for games and risk.
- [x] Phase 3 (results below): live service, daily snapshots, API, Forecast page.
- [ ] Going forward: score the stored daily snapshots against actuals to check the in-season news effects, which have no history to backtest on.

## Phase 1 results

`pnpm --filter server forecast:fetch`, then `forecast:backtest`. Each season is scored by a model fit on the other four. Drafted players (market rank <= 150); per-game scored with 20+ games.

Numbers below are the final model (after Phase 2 and the rank offset).

Preseason per-game error vs the consensus: PTS -4.4%, REB -3.4%, AST -2.2%, 3PM -1.2%, MIN -1.0%, TO -0.5%, STL/BLK even. Points improve in 4 of 5 seasons (2025-26 is +0.3%).

Games played: absolute error 13.1 to 12.2, squared error 19.2 to 16.1, bias -10.5 to +0.1 games. Injury risk (miss 20+): Brier 0.226 vs 0.249 for one flat rate; calibrated from 20% to 60%, a little high above 60%.

In-season, rest-of-season points error (consensus / season to date / ours): after 3 games 2.22 / 3.73 / 2.03, after 10 games 2.32 / 2.56 / 1.96, after 20 games 2.45 / 2.34 / 2.02. Ours is best at every checkpoint for every stat. Games left after 10 team games: 12.7 to 11.0.

What the ablation decided (all leave-one-season-out):

- Per-game corrections fit absolute error, not squared. Squared error let a few role collapses drag minutes down for everyone and made minutes worse.
- Per-game features: market and age only. A bias term hurt because the league-wide minutes level drifts by season (+0.6 in 2021-22, -1.6 in 2025-26). Team change and rookie did not help the preseason line.
- Games: bias and market (plus injury news, Phase 2). Risk: bias, market, projected games (plus injury news). Durability history, age, and rookie added nothing once the market was in, which matches the draft backtest's finding.
- The market gap is the log ratio of ranks with one draft round (12) added to both. Without it, ranks 1 vs 4 read as strongly as 50 vs 200, and the top 12 came out slightly worse than the consensus (points error 123 vs 121 summed over 60 players). With it the top 12 beat the consensus (119), and points, minutes, assists, and games all improve a little; 3PM gives back 0.4 points of its gain.
- Team change and rookie matter in-season instead: the fitted `freshRole` is 0.5, so their early games count twice as much.
- Fitted padding (games of preseason line): MIN 10, FGA 10, AST 12, PTS 15, FTA 15, REB 20, 3PM 20, TO 25, BLK 25, STL 40. Availability padding 30 team games.
- Ridge penalty barely matters between 0 and 0.01; 0.01 is a bit steadier.

Data notes: FantasyPros spells NOP and UTA as `NOR` and `UTH`, now aliased. Two captures were taken mid-season, so teams come from the schedule (the one team that played on a player's first game days), never the site's team column.

## Phase 2 results

`forecast:fetch --news` ran one date-bounded Google News search per player per season (`"Name" after: before:`, the 35 days before opening night) and cached the titles in `server/data/backtest/<season>/headlines.json`. Coverage: every projected player in all five seasons, 16-32 headlines on average, capped at 100 by Google. Titles are scored by the word lists in `tone.ts` (injury, positive, negative, noise). No LLM key is configured, so the LLM scorer was not built; the word lists are deterministic and testable.

Two features: `tone` (positive minus negative share) and `injuryNews` (injury share), both shrunk toward zero with 5 phantom neutral headlines.

- `tone` on per-game lines: no change in any stat (within 0.1%). Dropped. The market already prices what the headlines say.
- `injuryNews` on games: absolute error 12.3 to 12.2, equal or better in every season. Kept; the coefficient lowers games.
- `injuryNews` on risk: Brier 0.2261 to 0.2256. Kept; the coefficient raises risk.

The gains are small. They are kept because they are consistent and the live pipeline already fetches the same headlines.

## Phase 3 results

- `live.ts`: the live FantasyPros projections and ADP pages (Yahoo column for market rank), matched to ESPN players, with birth dates, prior games, team change from the schedule, and the same headline search window as the backtest.
- `service.ts` + the `forecast_refresh` job: preseason recomputes daily; from opening night on, the preseason line is frozen from the last snapshot before opening, and `current` pads games played through the last completed day. News comes from the draft intel pipeline (`player_intel`, last 30 days): known absences take games off, and a confident role, minutes, or trade item sets `freshRole`.
- `player_forecasts` table (migration 0003): one snapshot per player per day, so the in-season numbers can be scored later.
- The scheduler queues one refresh a day after 6am ET; intel ingest now includes forecast players.
- `GET /api/forecast`, `POST /api/forecast/refresh`, and the Forecast page: our line and its change against the consensus (preseason) or against opening night (in season), games, injury risk, and a detail row with the reasons and headlines.
- Live smoke test on 2026-10-15: 265 players. The top of the board moves a little (Gilgeous-Alexander 31.4 to 30.8 points); bigger changes come from the middle of the board and from games (stars projected for 73-77 games come out at 60-68).
