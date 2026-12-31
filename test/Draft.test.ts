import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { Choice, Draft } from "../src/index.ts";

const firstActorId = Choice.ActorId("X");
const secondActorId = Choice.ActorId("Y");
const thirdActorId = Choice.ActorId("Z");
const players = Array.map(Array.range(1, 6), (count) => Choice.AlternativeId(`p${count}`));
const player = (count: number) => Choice.AlternativeId(`p${count}`);
const teams = (picks: ReadonlyArray<Draft.Pick>) => Array.map(picks, (pick) => pick.team);
const bestAvailable = Draft.byRanking(() => players);
const drafted = (result: Draft.Result) =>
  Array.map(
    result.selections,
    (selection) => [selection.number, selection.team, selection.player] as const,
  );

describe("orders", () => {
  it("repeats the order every round in a linear draft", () => {
    expect(teams(Draft.linear([firstActorId, secondActorId, thirdActorId], 2))).toEqual([
      firstActorId,
      secondActorId,
      thirdActorId,
      firstActorId,
      secondActorId,
      thirdActorId,
    ]);
  });

  it("reverses the order every other round in a snake draft", () => {
    const picks = Draft.snake([firstActorId, secondActorId, thirdActorId], 3);
    expect(teams(picks)).toEqual([
      firstActorId,
      secondActorId,
      thirdActorId,
      thirdActorId,
      secondActorId,
      firstActorId,
      firstActorId,
      secondActorId,
      thirdActorId,
    ]);
    expect(Array.map(picks, (pick) => pick.round)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
  });

  it("rounds the number of rounds down, to at least one", () => {
    expect(teams(Draft.linear([firstActorId, secondActorId], 1.9))).toEqual([
      firstActorId,
      secondActorId,
    ]);
    expect(teams(Draft.snake([firstActorId, secondActorId], 0))).toEqual([
      firstActorId,
      secondActorId,
    ]);
  });

  it("inserts picks before an index, or at the end past it", () => {
    const extra: Draft.Pick = {
      round: 1,
      originalTeam: thirdActorId,
      team: thirdActorId,
      kind: "Priority",
    };
    expect(teams(Draft.insert(Draft.linear([firstActorId, secondActorId], 1), 1, [extra]))).toEqual(
      [firstActorId, thirdActorId, secondActorId],
    );
    expect(teams(Draft.insert(Draft.linear([firstActorId, secondActorId], 1), 9, [extra]))).toEqual(
      [firstActorId, secondActorId, thirdActorId],
    );
  });

  it.effect("trades a pick, which keeps its place and its original team", () =>
    Effect.gen(function* () {
      const picks = yield* Draft.trade(
        Draft.snake([firstActorId, secondActorId, thirdActorId], 2),
        (pick) => pick.round === 2 && pick.originalTeam === firstActorId,
        thirdActorId,
      );
      expect(teams(picks)).toEqual([
        firstActorId,
        secondActorId,
        thirdActorId,
        thirdActorId,
        secondActorId,
        thirdActorId,
      ]);
      expect(picks[5]?.originalTeam).toBe(firstActorId);
      const missing = yield* Effect.flip(
        Draft.trade(picks, (pick) => pick.round === 3, thirdActorId),
      );
      expect(missing.reason).toEqual({ _tag: "NoSuchPick", team: thirdActorId });
    }),
  );
});

describe("run", () => {
  const draft: Draft.Draft = {
    picks: Draft.snake([firstActorId, secondActorId, thirdActorId], 2),
    players,
  };

  it.effect("asks each pick's team in turn", () =>
    Effect.gen(function* () {
      const result = yield* Draft.run(draft, bestAvailable);
      expect(drafted(result)).toEqual([
        [1, firstActorId, player(1)],
        [2, secondActorId, player(2)],
        [3, thirdActorId, player(3)],
        [4, thirdActorId, player(4)],
        [5, secondActorId, player(5)],
        [6, firstActorId, player(6)],
      ]);
      expect(result.undrafted).toEqual([]);
    }),
  );

  it.effect("stops when the players run out, and forfeits a passing team's picks", () =>
    Effect.gen(function* () {
      const short = yield* Draft.run({ ...draft, players: Array.take(players, 4) }, bestAvailable);
      expect(short.selections).toHaveLength(4);
      const passing = yield* Draft.run(
        draft,
        Draft.byRanking((team) => (team === secondActorId ? [] : players)),
      );
      expect(Array.map(passing.selections, (selection) => selection.team)).toEqual([
        firstActorId,
        thirdActorId,
        thirdActorId,
        firstActorId,
      ]);
      expect(passing.undrafted).toEqual([player(5), player(6)]);
    }),
  );

  const claimed: Draft.Draft = {
    ...draft,
    claims: [{ player: player(1), team: thirdActorId, kind: "Academy" }],
  };

  it.effect("lets a claiming team match a bid for free", () =>
    Effect.gen(function* () {
      const result = yield* Draft.run(claimed, bestAvailable);
      // X bids on p1 at pick 1; Z matches, and X picks again.
      expect(result.selections[0]).toEqual({
        number: 1,
        round: 1,
        team: thirdActorId,
        player: player(1),
        matchedBidBy: Option.some(firstActorId),
      });
      expect(Array.map(result.selections, (selection) => selection.team)).toEqual([
        thirdActorId,
        firstActorId,
        secondActorId,
        thirdActorId,
        thirdActorId,
        secondActorId,
      ]);
      expect(result.payments[0]?.cost).toBe(0);
    }),
  );

  it.effect("makes a matching team forfeit its next pick", () =>
    Effect.gen(function* () {
      const result = yield* Draft.run(
        { ...claimed, matching: Draft.matchByForfeit },
        bestAvailable,
      );
      // Z's first own pick, then numbered 4, goes.
      expect(Array.map(result.selections, (selection) => selection.team)).toEqual([
        thirdActorId,
        firstActorId,
        secondActorId,
        thirdActorId,
        secondActorId,
        firstActorId,
      ]);
      expect(result.payments[0]).toMatchObject({ surrendered: [4], deficit: 0 });
    }),
  );

  it.effect("gives the player to the bidder when the claim is declined", () =>
    Effect.gen(function* () {
      const result = yield* Draft.run(
        claimed,
        Draft.byRanking(
          () => players,
          () => false,
        ),
      );
      expect(drafted(result)[0]).toEqual([1, firstActorId, player(1)]);
      expect(result.payments).toEqual([]);
    }),
  );

  it.effect("pays a points bill with later picks, sliding the last one back", () =>
    Effect.gen(function* () {
      // Picks are worth 60, 50, ..., 10 points; matching pick 1 costs 60.
      const matching = Draft.matchWithPoints({ points: (count) => Math.max(0, 70 - 10 * count) });
      const result = yield* Draft.run({ ...claimed, matching }, bestAvailable);
      // Z's picks after the match are 4 (30 points) and 5 (20): both go, and
      // 10 points are still owed once they run out.
      expect(result.payments[0]).toMatchObject({ cost: 60, surrendered: [4, 5], deficit: 10 });
      expect(result.deficits).toEqual({ Z: 10 });
      const discounted = yield* Draft.run(
        {
          ...claimed,
          matching: Draft.matchWithPoints({
            points: (count) => Math.max(0, 70 - 10 * count),
            discount: 0.5,
          }),
        },
        bestAvailable,
      );
      // 30 owed: pick 4 (30 points) pays it exactly.
      expect(discounted.payments[0]).toMatchObject({ cost: 30, surrendered: [4], deficit: 0 });
    }),
  );

  it.effect("rejects answers and drafts the rules do not allow", () =>
    Effect.gen(function* () {
      const unavailable = yield* Effect.flip(
        Draft.run(draft, () =>
          Effect.succeed(Draft.Response.Select({ player: Choice.AlternativeId("nobody") })),
        ),
      );
      expect(unavailable).toMatchObject({
        team: firstActorId,
        reason: { _tag: "PlayerUnavailable", player: "nobody" },
      });
      const noBid = yield* Effect.flip(
        Draft.run(draft, () => Effect.succeed(Draft.Response.Match())),
      );
      expect(noBid).toMatchObject({ reason: { _tag: "NoBid" } });
      // X bids on the player Z claims; Z must answer the bid, not pass.
      const pending = yield* Effect.flip(
        Draft.run(claimed, (turn) =>
          Effect.succeed(
            turn.actor === firstActorId
              ? Draft.Response.Select({ player: player(1) })
              : Draft.Response.Pass(),
          ),
        ),
      );
      expect(pending).toMatchObject({
        team: thirdActorId,
        reason: { _tag: "BidPending", player: player(1) },
      });
      const notInPool = yield* Effect.flip(
        Draft.run(
          {
            ...draft,
            claims: [
              { player: Choice.AlternativeId("nobody"), team: thirdActorId, kind: "Academy" },
            ],
          },
          bestAvailable,
        ),
      );
      expect(notInPool).toMatchObject({ reason: { _tag: "UnknownPlayer", player: "nobody" } });
      const twice = yield* Effect.flip(
        Draft.run(
          {
            ...draft,
            claims: [
              { player: player(1), team: thirdActorId, kind: "Academy" },
              { player: player(1), team: secondActorId, kind: "Academy" },
            ],
          },
          bestAvailable,
        ),
      );
      expect(twice).toMatchObject({ reason: { _tag: "DuplicateClaim", player: player(1) } });
    }),
  );
});

describe("errors", () => {
  it("say in words what is wrong", () => {
    const drafts: ReadonlyArray<Draft.InvalidDraftReason> = [
      { _tag: "NoSuchPick", team: firstActorId },
      { _tag: "UnknownPlayer", player: player(9) },
      { _tag: "DuplicateClaim", player: player(1) },
    ];
    expect(Array.map(drafts, (reason) => new Draft.InvalidDraft({ reason }).message)).toEqual([
      "no such pick to trade to X",
      "claimed player p9 is not in the pool",
      "player p1 is claimed twice",
    ]);
    const answers: ReadonlyArray<Draft.InvalidResponseReason> = [
      { _tag: "PlayerUnavailable", player: player(1) },
      { _tag: "BidPending", player: player(1) },
      { _tag: "NoBid" },
    ];
    expect(
      Array.map(
        answers,
        (reason) => new Draft.InvalidResponse({ team: firstActorId, reason }).message,
      ),
    ).toEqual([
      "team X: player p1 is not available",
      "team X: a bid on claimed player p1 awaits a match or decline",
      "team X: there is no bid to match or decline",
    ]);
  });
});
