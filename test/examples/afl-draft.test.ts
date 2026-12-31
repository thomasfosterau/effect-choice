import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { Choice, Draft } from "@thomasfosterau/effect-choice";
import * as AflDraft from "../../examples/afl-draft.ts";

const actorId = Choice.ActorId("A");
const actorIdResult = Choice.ActorId("B");
const third = Choice.ActorId("C");
const fourth = Choice.ActorId("D");
const entry = Choice.ActorId("E");
const field = Choice.ActorId("F");
const group = Choice.ActorId("G");
const handle = Choice.ActorId("H");
const item = Choice.ActorId("I");
const other = Choice.ActorId("J");
const players = Array.map(Array.range(1, 50), (count) => Choice.AlternativeId(`p${count}`));
const player = (count: number) => Choice.AlternativeId(`p${count}`);

// A ten-club league: A to H make the finals, and G wins the flag from seventh.
const season: AflDraft.Season = {
  ladder: [actorId, actorIdResult, third, fourth, entry, field, group, handle, item, other],
  eliminationFinalLosers: [field, handle],
  semiFinalLosers: [fourth, entry],
  preliminaryFinalLosers: [actorIdResult, third],
  runnerUp: actorId,
  premier: group,
};
const order = [other, item, handle, field, entry, fourth, third, actorIdResult, actorId, group];
const bigBoard = Draft.byRanking(() => players);

describe("draftOrder", () => {
  it.effect("puts non-finalists first, then finalists by the week they went out", () =>
    Effect.gen(function* () {
      expect(yield* AflDraft.draftOrder(season)).toEqual(order);
    }),
  );

  it.effect("rejects an inconsistent season", () =>
    Effect.gen(function* () {
      const twice = yield* Effect.flip(
        AflDraft.draftOrder({ ...season, semiFinalLosers: [fourth, field] }),
      );
      expect(twice._tag).toBe("InvalidAflDraft");
      const missing = yield* Effect.flip(
        AflDraft.draftOrder({ ...season, ladder: Array.drop(season.ladder, 1) }),
      );
      expect(missing._tag).toBe("InvalidAflDraft");
    }),
  );
});

describe("draftValueIndex", () => {
  it("values picks from 3,000 down to nothing", () => {
    expect(AflDraft.draftValueIndex(1)).toBe(3000);
    expect(AflDraft.draftValueIndex(18)).toBe(985);
    expect(AflDraft.draftValueIndex(73)).toBe(9);
    expect(AflDraft.draftValueIndex(74)).toBe(0);
  });
});

describe("run", () => {
  const draft: AflDraft.AflDraft = {
    season,
    rounds: 4,
    players,
    priorityPicks: [{ club: item, placement: "StartOfFirstRound" }],
    trades: [{ round: 1, originalClub: handle, club: actorIdResult }],
    nominations: [{ player: player(3), club: actorId, kind: "Academy" }],
  };

  it.effect("runs priority and traded picks in order", () =>
    Effect.gen(function* () {
      const result = yield* AflDraft.run({ ...draft, nominations: [] }, bigBoard);
      expect(Array.map(Array.take(result.selections, 12), (selection) => selection.team)).toEqual([
        item,
        other,
        item,
        actorIdResult,
        field,
        entry,
        fourth,
        third,
        actorIdResult,
        actorId,
        group,
        other,
      ]);
      expect(result.selections).toHaveLength(41);
      expect(result.undrafted).toHaveLength(9);
    }),
  );

  it.effect("lets the nominating club match a bid and pay for it in points", () =>
    Effect.gen(function* () {
      const result = yield* AflDraft.run(draft, bigBoard);
      // I bids on A's academy player with pick 3; A matches, and I picks again.
      expect(Array.take(result.selections, 4)).toEqual([
        { number: 1, round: 1, team: item, player: player(1), matchedBidBy: Option.none() },
        { number: 2, round: 1, team: other, player: player(2), matchedBidBy: Option.none() },
        { number: 3, round: 1, team: actorId, player: player(3), matchedBidBy: Option.some(item) },
        { number: 4, round: 1, team: item, player: player(4), matchedBidBy: Option.none() },
      ]);
      // Pick 3 is worth 2,234 points, so A owes 1,787. Its first-round pick
      // (now 11, 1,329 points) goes; its second-round pick (21, 878 points)
      // finishes the payment and slides to 41, the first place worth no more
      // than its remaining 420 points.
      expect(result.payments).toEqual([
        {
          team: actorId,
          player: player(3),
          cost: 1787,
          surrendered: [11],
          slid: Option.some({ from: 21, to: 41 }),
          deficit: 0,
        },
      ]);
      expect(
        Array.map(
          Array.filter(result.selections, (selection) => selection.team === actorId),
          (selection) => selection.number,
        ),
      ).toEqual([3, 29, 39, 41]);
      expect(result.deficits).toEqual({});
    }),
  );

  it.effect("gives the player to the bidder when the bid is declined", () =>
    Effect.gen(function* () {
      const result = yield* AflDraft.run(
        draft,
        Draft.byRanking(
          () => players,
          () => false,
        ),
      );
      expect(result.selections[2]).toEqual({
        number: 3,
        round: 1,
        team: item,
        player: player(3),
        matchedBidBy: Option.none(),
      });
      expect(result.payments).toEqual([]);
    }),
  );

  it.effect("carries what a club cannot pay as a deficit", () =>
    Effect.gen(function* () {
      const result = yield* AflDraft.run(
        {
          ...draft,
          rounds: 1,
          trades: [{ round: 1, originalClub: actorId, club: actorIdResult }],
        },
        Draft.byRanking(
          () => players,
          () => true,
        ),
      );
      expect(result.payments[0]?.deficit).toBe(1787);
      expect(result.deficits).toEqual({ A: 1787 });
    }),
  );

  it.effect("lets the nominating club take its own nominee without a bid", () =>
    Effect.gen(function* () {
      const result = yield* AflDraft.run(
        { ...draft, rounds: 1 },
        Draft.byRanking((club) => (club === actorId ? [player(3)] : Array.drop(players, 3))),
      );
      expect(
        Array.findFirst(result.selections, (selection) => selection.player === player(3)),
      ).toEqual(
        Option.some({
          number: 10,
          round: 1,
          team: actorId,
          player: player(3),
          matchedBidBy: Option.none(),
        }),
      );
    }),
  );

  it.effect("forfeits a passing club's remaining picks", () =>
    Effect.gen(function* () {
      const result = yield* AflDraft.run(
        { ...draft, nominations: [] },
        Draft.byRanking((club) => (club === other ? [] : players)),
      );
      expect(Array.filter(result.selections, (selection) => selection.team === other)).toEqual([]);
      expect(result.selections).toHaveLength(37);
    }),
  );

  it.effect("rejects answers the rules do not allow", () =>
    Effect.gen(function* () {
      const unavailable = yield* Effect.flip(
        AflDraft.run(draft, () =>
          Effect.succeed({ _tag: "Select", player: Choice.AlternativeId("nobody") }),
        ),
      );
      expect(unavailable).toMatchObject({ _tag: "InvalidResponse", team: item });
      const noBid = yield* Effect.flip(
        AflDraft.run(draft, () => Effect.succeed(Draft.Response.Match())),
      );
      expect(noBid._tag).toBe("InvalidResponse");
    }),
  );

  it.effect("rejects a draft that cannot be run", () =>
    Effect.gen(function* () {
      const errors = yield* Effect.forEach(
        [
          { ...draft, rounds: 0 },
          { ...draft, trades: [{ round: 5, originalClub: actorId, club: actorIdResult }] },
          {
            ...draft,
            nominations: [
              { player: Choice.AlternativeId("nobody"), club: actorId, kind: "FatherSon" as const },
            ],
          },
          { ...draft, discount: 2 },
        ],
        (invalid) => Effect.flip(AflDraft.run(invalid, bigBoard)),
        { concurrency: 1 },
      );
      expect(Array.map(errors, (error) => error._tag)).toEqual([
        "InvalidAflDraft",
        "InvalidDraft",
        "InvalidDraft",
        "InvalidAflDraft",
      ]);
    }),
  );
});
