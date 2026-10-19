import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { slotOfPick } from "../src/draft/order.ts";
import { fetchDraftRoom, matchRoomPlayer, parseDraftLink, parseListedPlayers, PrivateRoomError, readRoom, roomPollPlan } from "../src/draft/room.ts";
import { YahooApiError } from "../src/yahoo/types.ts";

const draftJson = {
  fantasy_content: {
    league: [
      { name: "Mock", draft_status: "draft", num_teams: 14 },
      {
        draft_results: {
          count: 28,
          0: { draft_result: { pick: 1, round: 1, team_key: "478.l.9.t.1", player_key: "478.p.1" } },
          1: { draft_result: { pick: 2, round: 1, team_key: "478.l.9.t.11", player_key: "478.p.2" } },
          2: { draft_result: { pick: 3, round: 1, team_key: "478.l.9.t.3" } },
        },
      },
    ],
  },
};

const teamsJson = {
  fantasy_content: {
    league: [
      { num_teams: 14 },
      {
        teams: {
          count: 1,
          0: {
            team: [[{ team_key: "478.l.9.t.11" }, { team_id: "11" }, { name: "Daniel" }, { draft_position: 11 }]],
          },
        },
      },
    ],
  },
};

describe("parseDraftLink", () => {
  it("reads the league and your team from a draft client link", () => {
    const parsed = parseDraftLink("https://basketball.fantasysports.yahoo.com/draftclient/nba/2797425/11?auth=");
    assert.deepEqual(parsed, { leagueId: "2797425", teamId: "11" });
  });

  it("rejects a link that has no team", () => {
    assert.equal(parseDraftLink("https://basketball.fantasysports.yahoo.com/nba/2797425"), null);
  });
});

describe("readRoom", () => {
  it("keeps filled picks, your seat, and the full round count", () => {
    const names = new Map([
      ["478.p.1", { name: "Jalen Johnson", team: "ATL" }],
      ["478.p.2", { name: "LaMelo Ball", team: "CHA" }],
    ]);
    const room = readRoom(draftJson, teamsJson, names);
    assert.equal(room.numTeams, 14);
    assert.equal(room.rounds, 2);
    assert.equal(room.teams[0]?.draftPosition, 11);
    assert.deepEqual(
      room.picks.map((p) => [p.pick, p.teamId, p.name]),
      [
        [1, "1", "Jalen Johnson"],
        [2, "11", "LaMelo Ball"],
      ],
    );
  });
});

describe("parseListedPlayers", () => {
  it("reads a name out of Yahoo's nested player record", () => {
    const players = parseListedPlayers({
      fantasy_content: {
        players: {
          count: 1,
          0: {
            player: [
              [
                { player_key: "478.p.2" },
                { name: { full: "LaMelo Ball" } },
                { editorial_team_abbr: "CHA" },
              ],
            ],
          },
        },
      },
    });
    assert.deepEqual(players, [{ playerKey: "478.p.2", name: "LaMelo Ball", team: "CHA" }]);
  });
});

describe("matchRoomPlayer", () => {
  const pool = [
    { playerKey: "espn.1", name: "PJ Washington", team: "DAL" },
    { playerKey: "espn.2", name: "Kelly Oubre", team: "PHI" },
    { playerKey: "espn.3", name: "Nicolas Claxton", team: "BKN" },
    { playerKey: "espn.4", name: "Franz Wagner", team: "ORL" },
    { playerKey: "espn.5", name: "Moritz Wagner", team: "ORL" },
  ];

  it("matches punctuation, a dropped suffix, and a short first name", () => {
    assert.equal(matchRoomPlayer(pool, "P.J. Washington", "DAL"), "espn.1");
    assert.equal(matchRoomPlayer(pool, "Kelly Oubre Jr.", "PHI"), "espn.2");
    assert.equal(matchRoomPlayer(pool, "Nic Claxton", "BKN"), "espn.3");
  });

  it("does not guess between two Wagners", () => {
    assert.equal(matchRoomPlayer(pool, "Moe Wagner", "ORL"), null);
  });
});

describe("roomPollPlan", () => {
  it("keeps the board when a poll is shorter than the picks already stored", () => {
    const existing = [1, 2, 3, 4].map((pick) => ({ pick, source: "room" }));
    assert.deepEqual(roomPollPlan(existing, [1, 2]), { behind: true, remove: [] });
  });

  it("keeps a manual pick Yahoo has not recorded yet", () => {
    const existing = [
      { pick: 1, source: "room" },
      { pick: 2, source: "manual" },
    ];
    assert.deepEqual(roomPollPlan(existing, [1]), { behind: true, remove: [] });
  });

  it("drops a stored pick once a poll reaches past it and no longer has it", () => {
    const existing = [
      { pick: 1, source: "room" },
      { pick: 2, source: "manual" },
      { pick: 3, source: "room" },
    ];
    assert.deepEqual(roomPollPlan(existing, [1, 3]), { behind: false, remove: [2] });
  });
});

const quietDraft = {
  fantasy_content: {
    league: [{ name: "Mock", draft_status: "draft", num_teams: 14 }, { draft_results: { count: 28 } }],
  },
};

function byPath(path: string): unknown {
  return path.endsWith("/teams") ? teamsJson : quietDraft;
}

describe("fetchDraftRoom", () => {
  it("reads a public room from the open feed", async () => {
    let signedIn = 0;
    const room = await fetchDraftRoom("public-room", {
      publicGet: async (path) => byPath(path),
      privateGet: async () => {
        signedIn += 1;
        throw new Error("should stay on the open feed");
      },
    });
    assert.equal(room.numTeams, 14);
    assert.equal(room.rounds, 2);
    assert.equal(signedIn, 0);
  });

  it("reads a private room with the signed-in account", async () => {
    const calls: string[] = [];
    const room = await fetchDraftRoom("private-room", {
      publicGet: async () => {
        throw new PrivateRoomError();
      },
      privateGet: async (path) => {
        calls.push(path);
        return byPath(path);
      },
    });
    assert.equal(room.numTeams, 14);
    assert.deepEqual(calls.sort(), ["league/nba.l.private-room/draftresults", "league/nba.l.private-room/teams"]);
  });

  it("says how to sign in when no Yahoo account is connected", async () => {
    await assert.rejects(
      () => fetchDraftRoom("closed-room", { publicGet: async () => { throw new PrivateRoomError(); } }),
      /Sign in with the Yahoo account/,
    );
  });

  it("says when the signed-in account is not in the room", async () => {
    await assert.rejects(
      () =>
        fetchDraftRoom("other-account", {
          publicGet: async () => {
            throw new PrivateRoomError();
          },
          privateGet: async () => {
            throw new YahooApiError(403, "", "nope");
          },
        }),
      /isn't in it/,
    );
  });
});

describe("your turn", () => {
  it("is slot 11 at pick 67 in a 14-team snake, and the next pick is not", () => {
    assert.equal(slotOfPick(67, 14), 11);
    assert.equal(slotOfPick(68, 14), 12);
  });
});
