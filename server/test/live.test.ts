import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBoard, findOnBoard, scopeEvents, wireAdds } from "../src/live/board.ts";
import { boardFromSaved, readSavedLeague } from "../src/live/saved-league.ts";
import { alertInjuries, injuriesOnBoard, injuryText } from "../src/live/news.ts";
import type { InjuryReport } from "../src/nba/espn.ts";
import { elapsedMinutes, parseMinutes, type LiveGame, type LivePlayer } from "../src/nba/espn.ts";
import { EXIT_IDLE_MINUTES, nextWake, SEASON_RECHECK_MS, SLATE_RECHECK_MS, trackGame, type GameTrack, type LiveEvent } from "../src/live/triggers.ts";

const player = (over: Partial<LivePlayer>): LivePlayer => ({
  espnId: "1",
  name: "Starter",
  team: "MEM",
  position: "G",
  starter: true,
  minutes: 0,
  stats: {},
  didNotPlay: false,
  reason: "",
  ejected: false,
  ...over,
});

const away = { abbr: "MEM", name: "Grizzlies", score: 0 };
const home = { abbr: "GSW", name: "Warriors", score: 0 };

const game = (elapsed: number, margin = 5): LiveGame => ({
  id: "g",
  state: "in",
  startsAt: "",
  elapsed,
  margin,
  away,
  home,
  detail: "",
});

function run(polls: Array<{ elapsed: number; players: LivePlayer[]; margin?: number }>, regulars = new Set<string>()) {
  let track: GameTrack | undefined;
  const kinds: string[] = [];
  for (const poll of polls) {
    const result = trackGame({ prev: track, game: game(poll.elapsed, poll.margin), players: poll.players, regulars });
    track = result.track;
    kinds.push(...result.events.map((e) => e.kind));
  }
  return kinds;
}

describe("parseMinutes", () => {
  it("reads a whole number or a clock", () => {
    assert.equal(parseMinutes("32"), 32);
    assert.equal(parseMinutes("32:30"), 32.5);
    assert.equal(parseMinutes(""), 0);
  });
});

describe("elapsedMinutes", () => {
  it("counts quarters and overtime", () => {
    assert.equal(elapsedMinutes(1, 720), 0);
    assert.equal(elapsedMinutes(2, 360), 18);
    assert.equal(elapsedMinutes(4, 0), 48);
    assert.equal(elapsedMinutes(6, 150), 55.5);
  });
});

describe("nextWake", () => {
  const now = Date.parse("2026-11-03T20:00:00Z");
  const slate = (state: LiveGame["state"], startsAt: string): LiveGame => ({
    id: startsAt,
    state,
    startsAt,
    elapsed: 0,
    margin: 0,
    away,
    home,
    detail: "",
  });

  it("sleeps until the first tip still to come", () => {
    const games = [slate("post", "2026-11-03T17:00Z"), slate("pre", "2026-11-04T02:30Z"), slate("pre", "2026-11-04T00:00Z")];
    assert.equal(nextWake(games, now), Date.parse("2026-11-04T00:00Z"));
  });

  it("checks again in a minute when a tip is late", () => {
    assert.equal(nextWake([slate("pre", "2026-11-03T19:30Z")], now), now + 60_000);
  });

  it("rechecks hourly once the slate is done and the season schedule is missing", () => {
    assert.equal(nextWake([slate("post", "2026-11-03T17:00Z")], now), now + SLATE_RECHECK_MS);
  });

  it("sleeps until the next tip on the season schedule", () => {
    const tomorrow = Date.parse("2026-11-04T23:00:00Z");
    const done = [slate("post", "2026-11-03T17:00Z")];
    assert.equal(nextWake(done, now, [Date.parse("2026-10-20T19:00:00Z"), tomorrow]), tomorrow);
  });

  it("looks again the next day when the season has no games left", () => {
    assert.equal(nextWake([slate("post", "2026-11-03T17:00Z")], now, []), now + SEASON_RECHECK_MS);
  });

  it("retries soon when the scoreboard is empty during a game that should be on", () => {
    const tipped = now - 30 * 60 * 1000;
    assert.equal(nextWake([], now, [tipped, Date.parse("2026-11-04T23:00:00Z")]), now + 5 * 60 * 1000);
  });
});

function moment(kind: LiveEvent["kind"], name: string, team: string): LiveEvent {
  return {
    kind,
    gameId: "g",
    detail: `${name} ${kind}`,
    player: {
      espnId: name,
      name,
      team,
      position: "G",
      starter: kind !== "surge",
      minutes: 20,
      stats: {},
      didNotPlay: kind === "scratch",
      reason: "",
      ejected: false,
    },
  };
}

describe("league board", () => {
  const board = buildBoard({
    rosters: [
      { fantasyTeam: "Me", mine: true, players: [{ name: "Ja Morant", nbaTeam: "MEM" }] },
      { fantasyTeam: "Them", mine: false, players: [{ name: "Jaren Jackson Jr.", nbaTeam: "MEM" }] },
    ],
    wire: [
      { name: "Ja Morant", nbaTeam: "MEM" },
      { name: "GG Jackson", nbaTeam: "MEM" },
      { name: "Vince Williams Jr.", nbaTeam: "GSW" },
    ],
  });

  it("keeps a rostered player off the wire and matches team abbreviations", () => {
    assert.equal(findOnBoard(board, "Ja Morant", "MEM")?.slot, "mine");
    assert.equal(findOnBoard(board, "Vince Williams Jr.", "GS")?.slot, "wire");
    assert.equal(findOnBoard(board, "Nobody", "MEM"), null);
  });

  it("watches every roster and the wire, and puts your injury first", () => {
    const wire = buildBoard({ rosters: [], wire: [{ name: "Deep Guy", nbaTeam: "PHI" }] });
    const scoped = scopeEvents(
      [moment("surge", "Deep Guy", "PHI"), moment("exit", "Ja Morant", "MEM"), moment("exit", "Random", "LAL")],
      [board, wire],
    );
    assert.deepEqual(
      scoped.map((e) => e.player.name),
      ["Ja Morant", "Deep Guy"],
    );
  });

  it("adds the wire teammate and names your player as the drop", () => {
    const adds = wireAdds(moment("exit", "Ja Morant", "MEM"), ["GG Jackson", "Jaren Jackson Jr."], board);
    assert.equal(adds.length, 1);
    assert.equal(adds[0]?.name, "GG Jackson");
    assert.equal(adds[0]?.dropName, "Ja Morant");
  });

  it("names the opponent who owns the injured player", () => {
    const adds = wireAdds(moment("exit", "Jaren Jackson Jr.", "MEM"), ["GG Jackson"], board);
    assert.equal(adds[0]?.dropName, null);
    assert.match(adds[0]?.context ?? "", /Them/);
  });

  it("treats a wire player on a minutes surge as the add", () => {
    const adds = wireAdds(moment("surge", "GG Jackson", "MEM"), [], board);
    assert.deepEqual(adds, [{ name: "GG Jackson", dropName: null, context: "GG Jackson is on the wire." }]);
  });

  it("treats anyone left off the saved rosters as a free agent", () => {
    const saved = buildBoard({
      rosters: [{ fantasyTeam: "Me", mine: true, players: [{ name: "Ja Morant", nbaTeam: "MEM" }] }],
      wire: [],
    });
    const scoped = scopeEvents(
      [moment("surge", "GG Jackson", "MEM"), moment("exit", "Ja Morant", "MEM")],
      [saved],
      true,
    );
    assert.deepEqual(
      scoped.map((event) => event.player.name),
      ["Ja Morant", "GG Jackson"],
    );
    const adds = wireAdds(moment("exit", "Ja Morant", "MEM"), ["GG Jackson"], saved, true);
    assert.equal(adds.length, 1);
    assert.equal(adds[0]?.name, "GG Jackson");
    assert.equal(adds[0]?.dropName, "Ja Morant");
    assert.equal(wireAdds(moment("exit", "Ja Morant", "MEM"), ["GG Jackson"], saved).length, 0);
  });
});

describe("saved league", () => {
  it("marks our team and leaves everyone else as an opponent", () => {
    const league = readSavedLeague();
    assert.ok(league);
    assert.equal(league.mine, "Daniel's Diddly Team");
    const board = boardFromSaved(league);
    assert.equal(findOnBoard(board, "Jalen Brunson", "NYK")?.slot, "mine");
    assert.equal(findOnBoard(board, "Shai Gilgeous-Alexander", "OKC")?.slot, "opponent");
    assert.equal(findOnBoard(board, "Nobody Special", "LAL"), null);
  });
});

describe("injuries", () => {
  const board = buildBoard({
    rosters: [
      { fantasyTeam: "Me", mine: true, players: [{ name: "Ja Morant", nbaTeam: "MEM" }] },
      { fantasyTeam: "Them", mine: false, players: [{ name: "Jaren Jackson Jr.", nbaTeam: "MEM" }] },
    ],
    wire: [{ name: "GG Jackson", nbaTeam: "MEM" }],
  });
  const report = (name: string, status: string): InjuryReport => ({
    athleteId: name,
    name,
    position: "G",
    status,
    comment: "Left ankle sprain",
    returnDate: null,
  });

  it("keeps roster and wire injuries, and alerts only an out or doubtful on a roster", () => {
    const hits = injuriesOnBoard(
      [report("Ja Morant", "Out"), report("GG Jackson", "Out"), report("Jaren Jackson Jr.", "Questionable"), report("Nobody", "Out")],
      board,
    );
    assert.deepEqual(
      hits.map((hit) => hit.player.name),
      ["Ja Morant", "GG Jackson", "Jaren Jackson Jr."],
    );
    assert.deepEqual(
      alertInjuries(hits).map((hit) => hit.player.name),
      ["Ja Morant"],
    );
    assert.match(injuryText(hits[0]!), /your roster/);
  });
});

describe("trackGame", () => {
  it("flags a starter who stops playing, once", () => {
    const kinds = run([
      { elapsed: 10, players: [player({ minutes: 9 })] },
      { elapsed: 14, players: [player({ minutes: 12 })] },
      { elapsed: 14 + EXIT_IDLE_MINUTES, players: [player({ minutes: 12 })] },
      { elapsed: 30, players: [player({ minutes: 12 })] },
    ]);
    assert.deepEqual(kinds, ["exit"]);
  });

  it("lets a normal rest stretch pass", () => {
    const kinds = run([
      { elapsed: 8, players: [player({ minutes: 8 })] },
      { elapsed: 15, players: [player({ minutes: 8 })] },
      { elapsed: 17, players: [player({ minutes: 10 })] },
    ]);
    assert.deepEqual(kinds, []);
  });

  it("ignores starters sitting in a blowout", () => {
    const kinds = run([
      { elapsed: 30, players: [player({ minutes: 26 })], margin: 25 },
      { elapsed: 44, players: [player({ minutes: 26 })], margin: 25 },
    ]);
    assert.deepEqual(kinds, []);
  });

  it("flags a bench player on starter minutes", () => {
    const kinds = run([{ elapsed: 20, players: [player({ starter: false, minutes: 14 })] }]);
    assert.deepEqual(kinds, ["surge"]);
  });

  it("flags a regular who is suddenly out, not a coach's decision or a long absence", () => {
    const sitting = [
      player({ espnId: "a", didNotPlay: true, reason: "RIGHT ANKLE SPRAIN" }),
      player({ espnId: "b", didNotPlay: true, reason: "COACH'S DECISION" }),
      player({ espnId: "c", didNotPlay: true, reason: "LEFT KNEE SURGERY" }),
    ];
    const kinds = run([{ elapsed: 2, players: sitting }], new Set(["a", "b"]));
    assert.deepEqual(kinds, ["scratch"]);
  });
});
