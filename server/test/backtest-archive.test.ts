import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAdp, parseProjections, tableRows, withAttempts } from "../src/backtest/sources/archive.ts";
import { parseSeasonDays } from "../src/backtest/sources/espn-history.ts";

const TOTALS = `
<table><thead><tr><th>Player</th><th>PTS</th><th>REB</th><th>AST</th><th>BLK</th><th>STL</th><th>FG%</th><th>FT%</th><th>3PM</th><th>GP</th><th>MIN</th><th>TO</th></tr></thead>
<tbody>
<tr class="mpb-player-1"><td class="player-label"><a href="#" class="player-name">Joel Embiid</a> <small>(PHI - PF,C)</small> <small>DTD</small></td>
<td class="center">2,045</td><td>796</td><td>262</td><td>100</td><td>75</td><td>.498</td><td>.826</td><td>88</td><td>67</td><td>2,272</td><td>214</td></tr>
<tr><td><a>Nobody</a> <small>(FA - SG)</small></td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td>.000</td><td>.000</td><td>0</td><td>0</td><td>0</td><td>0</td></tr>
</tbody></table>`;

const ADP = `
<table><tr><th>Rank</th><th>Player</th><th>Yahoo</th><th>ESPN</th><th>AVG</th>
<tr><td>1</td><td><a>Nikola Jokic</a> <small>(DEN - C)</small></td><td>1</td><td>1</td><td>1.0</td>
<tr><td>2</td><td><a>Amir Coffey</a> <small>(FA - SG,SF,PF)</small></td><td>63</td><td>&nbsp;</td><td>63.0</td>
</table>`;

describe("FantasyPros archive parsers", () => {
  it("splits rows that are never closed", () => {
    assert.equal(tableRows(ADP).length, 3);
  });

  it("turns season totals into per-game lines and drops players with no games", () => {
    const [embiid, ...rest] = parseProjections(TOTALS, "totals");
    assert.equal(rest.length, 0);
    assert.equal(embiid!.name, "Joel Embiid");
    assert.equal(embiid!.team, "PHI");
    assert.equal(embiid!.gp, 67);
    assert.ok(Math.abs(embiid!.line.PTS - 2045 / 67) < 1e-9);
    assert.equal(embiid!.fgPct, 0.498);
  });

  it("reads the ESPN ADP column and leaves blanks empty", () => {
    const rows = parseAdp(ADP);
    assert.deepEqual(rows.map((r) => [r.name, r.espn]), [["Nikola Jokic", 1], ["Amir Coffey", null]]);
  });

  it("solves shot attempts so the projected points add back up", () => {
    const [embiid] = parseProjections(TOTALS, "totals");
    const line = withAttempts(embiid!, 0.5);
    assert.ok(Math.abs(2 * line.FGM + line["3PM"] + line.FTM - line.PTS) < 1e-9);
    assert.ok(Math.abs(line.FGM / line.FGA - 0.498) < 1e-9);
    assert.ok(Math.abs(line.FTA / line.FGA - 0.5) < 1e-9);
  });
});

describe("parseSeasonDays", () => {
  it("dates each scoring period in US Eastern time", () => {
    const json = {
      settings: {
        proTeams: [
          // 7:30 PM Eastern on Oct 21 is already Oct 22 in UTC.
          { proGamesByScoringPeriod: { "1": [{ scoringPeriodId: 1, date: Date.parse("2025-10-21T23:30:00Z") }] } },
          { proGamesByScoringPeriod: { "2": [{ scoringPeriodId: 2, date: Date.parse("2025-10-23T02:00:00Z") }] } },
        ],
      },
    };
    assert.deepEqual(parseSeasonDays(json), [
      { period: 1, date: "2025-10-21" },
      { period: 2, date: "2025-10-22" },
    ]);
  });
});
