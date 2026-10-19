# Elite Fantasy Basketball: what the site teaches, and what we changed

## Thesis

In head-to-head category leagues you do not need to be good at everything. You need to beat the team in front of you in 5 of 9 categories, every week. Elite Fantasy Basketball (EFB) builds its whole draft approach on that idea. Pick categories to concede, build around players whose value jumps once those categories are ignored, and lean on the fact that the room drafts off the host site's rankings, so most of it can be predicted. Our old draft engine punted by maximizing our own category totals, with a flat penalty for each conceded category. It never looked at the other eleven teams. The new engine forecasts the room from ADP and reads each rival's punt from their picks. It scores every pick by what it does to our record against each real opponent. In an each-category league like ours that means expected categories won per week. In a one-win league it would mean the chance of taking 5 or more.

## The story in plain English

Picture a 12-team draft. Almost everyone drafts from the list the host site shows them, so player X goes around pick 20 and player Y around pick 45, give or take a few spots. That makes the draft much more predictable than it feels in the moment.

EFB's main point is that trying to be average in all nine categories is a trap. The host site's rankings already price balanced players fairly, so a balanced team ends up merely average. Instead you pick one or two categories to throw away, say free throw percentage. Suddenly a big man who shoots 60% from the line is no longer a flawed player. He is a great one, and you can get him later than he is worth to you.

There is a catch, and it is the one you spotted: a punt is only good relative to everyone else. If three or four teams all punt field goal percentage, they all fight over the same handful of bigs, and the strategy gets expensive. EFB warns about exactly this. If nobody punts blocks, the shot blockers fall to you cheaply. So the right move depends on what the room is doing, not just on your own roster.

And the scoreboard is not "most total value". It is "win 5 categories this week against this opponent". A team that wins 5 categories by a little beats a team that wins 4 categories by a lot.

So the engine now does what a sharp human drafter does:

1. It assumes the room drafts near ADP.
2. It watches each rival's picks and works out what they seem to be punting.
3. It plays the rest of the draft forward and imagines everyone's final roster.
4. For each player we could take, it asks how often we win the week, against each rival, if we take him now and keep drafting sensibly.

The punt build falls out of that. It is whichever plan wins the most weeks against the teams we will actually face.

## What was collected

- **Scope.** Every post on elitefantasybasketball.com reachable through its WordPress API: 740 posts, 736 fetched. Of those, 152 are about drafting and strategy (punting guides, pairing guides, rankings, fast starts, busts and sleepers, playoff schedules, mock draft reviews, and the free previews). Together they come to about 88,000 words of readable text.
- **The paywall.** 130 of the 152 posts are members-only. For those, only the free opening is public, usually the reasoning behind the build without the player lists. The free previews (2024 and 2026), the free punting guides, and a few long analysis pieces are complete. So the report captures how EFB thinks, but not their full player rankings or build-specific target lists. Nothing was taken from behind the login.
- **Seasons.** Guides from 22/23 through 26/27. The 26/27 set (published August to October 2026) was weighted most heavily. The older seasons were used to check which ideas come back every year.

## Findings

### 1. Punting is the default in H2H, not a gimmick

The site argues every year that a team strong in all nine categories cannot exist at host-site prices. Even with perfect picks, it says, "we are going to have a weakness somewhere." Rather than spread thin, you choose the weakness on purpose and pour the saved value into the categories you keep. Roto is the exception: there EFB allows at most one light punt, because every category counts toward standings.

What this means for us: the engine should treat punting as an outcome of optimizing, not as a penalty to resist. The H-scoring paper (Rosenof, arXiv 2409.09884) reaches the same place from the math side. When you optimize directly for matchup wins, punting emerges on its own.

### 2. The room is predictable because it drafts from the host site

EFB keeps returning to the host site's draft-room rankings and auction prices. It tells readers to know exactly what each player is going for on Yahoo or ESPN, because those numbers shape every draft regardless of how experienced the league is. Their tools (Team Building Tool, sleepers/busts by platform) are built around the gap between the host site's price and a player's value under a given build.

What this means for us: ADP is a forecast of the room, not just a tiebreaker. The engine now plays the draft forward on ADP to predict who is gone when.

### 3. Crowded punts get expensive, so read the room

- **Punt FG% is the most popular build**, and in 8-cat it is often the best. The 26/27 punt FG% guide warns that a competitive 12-team league usually has three or four punt FG% teams chasing the same small group of bigs. One badly timed run on bigs can sink the plan.
- **Punt FT% and punt assists** are also common.
- **Punt blocks and punt steals** are pitched as builds that work as a primary plan and also as a mid-draft pivot. You want a backup plan because one rival's reach can wreck plans A and B.
- **Punt threes** is called arguably the best 9-cat build. It reshuffles the rankings the most, it pushes traditional bigs up, and it pairs best with Jokic, SGA, and Cade-type starts.

What this means for us: the value of a punt depends on how many rivals share it. The engine now reads each rival's lean and lets leaning teams pull their kind of player off the board early, so a crowded punt gets more expensive in our forecast too.

### 4. Win five categories, and the percentages are the floor

The site frames a winning team as one with a clear path to five categories each week. A recurring example: punt assists, win both percentages, and win turnovers, and you are most of the way there. The 26/27 previews make a related point about bad weeks (injuries, light schedules). A team built around FG% and FT% can still win three or four categories and survive the week, while one built on counting stats folds. Percentages do not care how many games you play.

What this means for us: the target is matchup results against each opponent, not total value. Each category is a coin weighted by the gap between rosters. In our league every category counts toward the standings, so the engine maximizes categories won per week. A punt has to earn back the category it gives up every single week. In one-win leagues it would instead maximize the chance of taking a majority.

### 5. Fit beats best-available

The pairing guides (three parts per season) lay out which second- and third-round players fit each likely first-rounder under each build. The 26/27 pairing guide adds schedule fit too. Two stars who play only five combined games in the fantasy finals week call for aggressive targeting of four-game players there. The site also warns about the "popcorn" categories (points, rebounds, assists) that fantasy players overvalue. Winning points by a mile counts the same as winning it by one.

What this means for us: a player's value depends on the roster he joins and on the categories that are close against the rivals. The engine now credits a pick for the categories it swings against the field, and big leads in already-won categories count for nothing.

### 6. Guard categories go early, big-man categories can wait

The punt FT% guide notes that the strongest sources of points, assists, steals, and FT% have always sat in the early rounds. Bigs who wreck FT% but bring boards, blocks, and FG% can now be found in round three and later. In practice that means taking scarce guard production early and finding big-man categories later.

What this means for us: this falls out of the forecast. When the room will clear out assists by round four, the engine sees our assist chances drop if we wait.

### 7. Other durable ideas

- **Steals barely relate to the other categories** (from the 26/27 punt steals correlation section). Conceding them costs little elsewhere, apart from a small hit to assists.
- **Durability matters more in H2H than in roto.** A 60-game player can still help in roto but rarely does in H2H.
- **Auctions:** balanced spending beats stars and scrubs, which the site calls low floor and low hit rate.
- **Playoff schedules** (the playoff schedule posts each season) should break ties in the later rounds.
- **Third-round reversal (3RR)** drafts get their own pairing combos and a mock review (25/26, pick 7).

## How the strategy changed

The old engine compared about fifteen punt builds by our own roster strength, plus a greedy simulation of our picks, minus a fixed penalty per punted category. It ignored the other teams. The new engine changes four things:

1. **The room is forecast** (`server/src/draft/field.ts`). Rivals draft by ADP. Once a rival has three players, any category where they sit at least one standard deviation below the league reads as a punt (two at most). From then on, that team takes the best fit for its build among the top three players left on ADP. This is the "monitor what the other teams are drafting" piece. It updates after every pick.
2. **The goal is weekly wins against real opponents** (`server/src/draft/matchup.ts`). For each rival we compare final category totals. Each category's win chance comes from the gap divided by the week-to-week spread, as in the G-score paper's appendix (arXiv 2307.02188). How a week counts follows the league's Yahoo scoring type. Under head-to-head categories (ours) it is the expected share of categories won. Under one-win it is the chance of taking a majority, with a tie counting half. The number we maximize is the average across all rivals.
3. **Builds compete on that number** (`server/src/draft/punt.ts`). Each of eighteen builds (balanced, nine single punts, eight pairings) is played out to the last pick. Its fit is the weekly win rate it produces. The per-category penalty and the ADP slack setting are gone. A punt now wins only if it beats the field. Early rounds still hedge across builds, and later rounds commit.
4. **Picks are scored by what they do to our odds** (`server/src/draft/recommend.ts`). Each available player is tested as our next pick under the leading builds. The candidate list shows his win rate and the categories he swings. A side panel lists every rival with its read punt, our odds against it, and the categories we lead and trail.

In a calibration run on our 400 real projections (12 teams, 13 rounds, from slots 7 and 12, each-category scoring), final rosters projected to about 4.8 of 9 categories a week against the average rival (a 53-54% category win rate). That is favored against 10 of 11 teams, and the punt reads on rival teams looked sensible. The edges between builds are small, a tenth of a category a week or less. Slot 7 stayed close to balanced with a late lean toward punt blocks. Slot 12 settled on punt FG% or punt REB. Our league counts every category toward the regular-season standings and then advances the team that wins more categories in each playoff week, so a punt is worth it when the team still projects to make the bracket.

## Limits

- The paywalled guides' player lists and rankings were not available. The engine uses our own projections and the host site's ADP, not EFB's rankings.
- Third-round reversal is not modeled. The snake order is standard.
- Practice mode still fills rival picks with random noise around ADP, not with the lean model. That is fine when the other teams' picks are entered by hand.
- The pull toward Yahoo's preseason rank is learned per room from rival picks. Before about two rounds are in, the forecast stays close to Yahoo's ADP.
- The backtest's opponents still do not punt, so backtest gains understate the effect of reading the room.
