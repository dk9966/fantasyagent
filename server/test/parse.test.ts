import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLoginGuid, parseNbaTeams, parseRoster } from "../src/yahoo/parse.ts";
import { addDropXml, rosterPutXml } from "../src/yahoo/xml.ts";

describe("parseLoginGuid", () => {
  it("reads the signed-in user's guid", () => {
    const json = { fantasy_content: { users: { 0: { user: [{ guid: "abc" }] }, count: 1 } } };
    assert.equal(parseLoginGuid(json), "abc");
  });
});

describe("parseNbaTeams", () => {
  it("walks nested league teams from the Yahoo JSON shape", () => {
    const json = {
      fantasy_content: {
        users: {
          0: {
            user: [
              { guid: "abc" },
              {
                games: {
                  0: {
                    game: [
                      { game_key: "428", code: "nba", season: "2025" },
                      {
                        leagues: {
                          0: {
                            league: [
                              { league_key: "428.l.1", name: "Tuesday Night" },
                              {
                                teams: {
                                  0: {
                                    team: [[{ team_key: "428.l.1.t.2" }, { name: "Ice Water" }]],
                                  },
                                  count: 1,
                                },
                              },
                            ],
                          },
                          count: 1,
                        },
                      },
                    ],
                  },
                  count: 1,
                },
              },
            ],
          },
          count: 1,
        },
      },
    };
    const teams = parseNbaTeams(json);
    assert.equal(teams.length, 1);
    assert.equal(teams[0]?.teamKey, "428.l.1.t.2");
    assert.equal(teams[0]?.leagueName, "Tuesday Night");
    assert.equal(teams[0]?.gameCode, "nba");
  });
});

describe("parseRoster", () => {
  it("flattens Yahoo roster players", () => {
    const json = {
      fantasy_content: {
        team: [
          [
            { team_key: "428.l.1.t.2" },
            {
              roster: {
                date: "2026-01-15",
                players: {
                  0: {
                    player: [
                      [
                        { player_key: "428.p.1" },
                        { name: { full: "Nikola Jokic" } },
                        { editorial_team_abbr: "Den" },
                        { status: "" },
                        { eligible_positions: [{ position: "C" }, { position: "PF" }] },
                        { selected_position: { position: "C" } },
                      ],
                    ],
                  },
                  count: 1,
                },
              },
            },
          ],
        ],
      },
    };
    const roster = parseRoster(json);
    assert.equal(roster.players[0]?.name, "Nikola Jokic");
    assert.equal(roster.players[0]?.selectedPosition, "C");
  });
});

describe("xml", () => {
  it("builds a date-based roster PUT", () => {
    const xml = rosterPutXml("2026-01-15", [{ playerKey: "428.p.1", position: "BN" }]);
    assert.match(xml, /<coverage_type>date<\/coverage_type>/);
    assert.match(xml, /<date>2026-01-15<\/date>/);
  });

  it("uses source_team_key on the drop half", () => {
    const xml = addDropXml({
      teamKey: "428.l.1.t.2",
      addPlayerKey: "428.p.9",
      dropPlayerKey: "428.p.8",
    });
    assert.match(xml, /<source_team_key>428.l.1.t.2<\/source_team_key>/);
    assert.match(xml, /<destination_team_key>428.l.1.t.2<\/destination_team_key>/);
  });
});
