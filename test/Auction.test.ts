import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { Auction, Choice, TieBreak } from "../src/index.ts";

const firstActorId = Choice.ActorId("A");
const secondActorId = Choice.ActorId("B");
const thirdActorId = Choice.ActorId("C");
const bid = (bidder: Choice.ActorId, quantity: number, price: number): Auction.Bid => ({
  bidder,
  quantity,
  price,
});
const allocated = (result: Auction.Result) =>
  Array.map(result.allocations, (allocation) => allocation.allocated);
const prices = (result: Auction.Result) =>
  Array.map(result.allocations, (allocation) => allocation.price);

describe("run", () => {
  // Three units: A's two at 10 fill first, then B's two at 8 share the one left.
  const bids = [bid(firstActorId, 2, 10), bid(secondActorId, 2, 8), bid(thirdActorId, 1, 6)];

  it.effect("fills the best bids first and prices each at its own bid", () =>
    Effect.gen(function* () {
      const result = yield* Auction.run({ supply: 3 }, bids);
      expect(allocated(result)).toEqual([2, 1, 0]);
      expect(prices(result)).toEqual([Option.some(10), Option.some(8), Option.none()]);
      expect(result.marginalPrice).toEqual(Option.some(8));
      expect(result.allocatedAtMargin).toEqual(Option.some(50));
      expect(
        Option.map(result.weightedAveragePrice, (position) => Math.round(position * 100) / 100),
      ).toEqual(Option.some(9.33));
      expect(result.coverage).toBeCloseTo(5 / 3);
    }),
  );

  it.effect("prices every successful bid at the margin under uniform pricing", () =>
    Effect.gen(function* () {
      const result = yield* Auction.run({ supply: 3, pricing: Auction.uniform }, bids);
      expect(prices(result)).toEqual([Option.some(8), Option.some(8), Option.none()]);
    }),
  );

  it.effect("prices at the best rejected bid under first-rejected pricing", () =>
    Effect.gen(function* () {
      const vickrey = yield* Auction.run({ supply: 1, pricing: Auction.firstRejected }, [
        bid(firstActorId, 1, 120),
        bid(secondActorId, 1, 100),
      ]);
      expect(prices(vickrey)).toEqual([Option.some(100), Option.none()]);
      // A bid below the reserve never competed, so the winner pays the reserve.
      const reserved = yield* Auction.run(
        { supply: 1, pricing: Auction.firstRejected, reserve: 110 },
        [bid(firstActorId, 1, 120), bid(secondActorId, 1, 100)],
      );
      expect(prices(reserved)).toEqual([Option.some(110), Option.none()]);
    }),
  );

  it.effect("rejects bids worse than the reserve", () =>
    Effect.gen(function* () {
      const result = yield* Auction.run({ supply: 3, reserve: 9 }, bids);
      expect(allocated(result)).toEqual([2, 0, 0]);
      expect(result.allocated).toBe(2);
      const lowest = yield* Auction.run({ supply: 3, better: "Lowest", reserve: 8 }, bids);
      // Lower is better: C's 6 fills first, then B's 8; A's 10 is over the reserve.
      expect(allocated(lowest)).toEqual([0, 2, 1]);
    }),
  );

  it.effect("fills marginal bids whole by lot when asked", () =>
    Effect.gen(function* () {
      const result = yield* Auction.run({ supply: 2, rationing: "ByLot" }, [
        bid(firstActorId, 2, 5),
        bid(secondActorId, 2, 5),
      ]).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.first));
      expect(allocated(result)).toEqual([2, 0]);
      const refused = yield* Auction.run({ supply: 2, rationing: "ByLot" }, [
        bid(firstActorId, 2, 5),
        bid(secondActorId, 2, 5),
      ]).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.refuse), Effect.flip);
      expect(refused._tag).toBe("TieUnresolved");
    }),
  );

  it.effect("shares the margin pro rata in whole units, ties to the tie rule", () =>
    Effect.gen(function* () {
      const tied = [
        bid(firstActorId, 100, 4),
        bid(secondActorId, 100, 4),
        bid(thirdActorId, 100, 4),
      ];
      const first = yield* Auction.run({ supply: 200, unit: 100 }, tied).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.first),
      );
      expect(allocated(first)).toEqual([100, 100, 0]);
      const refused = yield* Auction.run({ supply: 200, unit: 100 }, tied).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
        Effect.flip,
      );
      expect(refused).toMatchObject({
        context: { _tag: "ProRataRounding", price: 4 },
        tied: Array.map(tied, (tiedBid, index) => ({ index, bid: tiedBid })),
      });
      // Exact shares of 1.125, 0.75, 0.75 and 0.375 units: A's one unit,
      // then the two left over to B and C, the largest remainders.
      const uneven = yield* Auction.run({ supply: 300, unit: 100 }, [
        bid(firstActorId, 300, 4),
        bid(secondActorId, 200, 4),
        bid(thirdActorId, 200, 4),
        bid(firstActorId, 100, 4),
      ]).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.refuse));
      expect(allocated(uneven)).toEqual([100, 100, 100, 0]);
    }),
  );

  it.effect("allocates everything bid when undersubscribed", () =>
    Effect.gen(function* () {
      const result = yield* Auction.run({ supply: 10 }, bids);
      expect(result.allocated).toBe(5);
      expect(result.coverage).toBe(0.5);
      const empty = yield* Auction.run({ supply: 10 }, []);
      expect(empty.marginalPrice).toEqual(Option.none());
      expect(empty.weightedAveragePrice).toEqual(Option.none());
    }),
  );

  it.effect("rejects auctions and bids that break the rules", () =>
    Effect.gen(function* () {
      const supply = yield* Effect.flip(Auction.run({ supply: 0 }, []));
      expect(supply).toMatchObject({ reason: { _tag: "InvalidSupply", supply: 0, unit: 1 } });
      const noUnit = yield* Effect.flip(Auction.run({ supply: 1, unit: 0 }, []));
      expect(noUnit).toMatchObject({ reason: { _tag: "InvalidUnit", unit: 0 } });
      const unit = yield* Effect.flip(
        Auction.run({ supply: 10, unit: 5 }, [bid(firstActorId, 7, 1)]),
      );
      expect(unit).toMatchObject({
        index: 0,
        reason: { _tag: "InvalidQuantity", quantity: 7, unit: 5, minimum: 5 },
      });
      const price = yield* Effect.flip(
        Auction.run({ supply: 10 }, [bid(firstActorId, 1, 1), bid(secondActorId, 1, NaN)]),
      );
      expect(price).toMatchObject({ index: 1, reason: { _tag: "InvalidPrice", price: NaN } });
      const minimum = yield* Effect.flip(
        Auction.run({ supply: 10, minimumBid: 2 }, [bid(firstActorId, 1, 1)]),
      );
      expect(minimum._tag).toBe("InvalidBid");
    }),
  );

  it.effect(
    "rejects a reserve that is not a number and a minimum bid that is not whole units",
    () =>
      Effect.gen(function* () {
        const sale = { supply: 10, unit: 5 };
        const settings: ReadonlyArray<Auction.Auction> = [
          { ...sale, reserve: NaN },
          { ...sale, minimumBid: -5 },
          { ...sale, minimumBid: 0 },
          { ...sale, minimumBid: 7 },
          { ...sale, minimumBid: NaN },
        ];
        const reasons = yield* Effect.forEach(
          settings,
          (auction) => reasonOf(Auction.run(auction, [bid(firstActorId, -5, 1)])),
          { concurrency: 1 },
        );
        expect(reasons).toEqual([
          { _tag: "InvalidReserve", reserve: NaN },
          { _tag: "InvalidMinimumBid", minimumBid: -5, unit: 5 },
          { _tag: "InvalidMinimumBid", minimumBid: 0, unit: 5 },
          { _tag: "InvalidMinimumBid", minimumBid: 7, unit: 5 },
          { _tag: "InvalidMinimumBid", minimumBid: NaN, unit: 5 },
        ]);
      }),
  );

  it.effect("fills lots in the order drawn, the last one partly", () =>
    Effect.gen(function* () {
      const lastFirst: TieBreak.Rule = {
        choose: (tied) => Effect.succeed(Array.lastNonEmpty(tied)),
      };
      const result = yield* Auction.run({ supply: 4, rationing: "ByLot" }, [
        bid(firstActorId, 2, 5),
        bid(secondActorId, 3, 5),
        bid(thirdActorId, 3, 5),
      ]).pipe(Effect.provideService(TieBreak.TieBreak, lastFirst));
      expect(allocated(result)).toEqual([0, 1, 3]);
    }),
  );
});

describe("run at scale", () => {
  // More bids than a call takes arguments.
  const count = 200_000;

  it.effect("clears a tender of 200,000 bids at distinct prices", () =>
    Effect.gen(function* () {
      const result = yield* Auction.run(
        { supply: count - 1, pricing: Auction.firstRejected },
        Array.makeBy(count, (index) => bid(firstActorId, 1, index)),
      );
      expect(result.allocated).toBe(count - 1);
      expect(result.marginalPrice).toEqual(Option.some(1));
      expect(result.allocations[count - 1]?.price).toEqual(Option.some(0));
    }),
  );

  it.effect("shares one price level among 200,000 bids", () =>
    Effect.gen(function* () {
      // One unit each, and the one left over to the first.
      const result = yield* Auction.run(
        { supply: count + 1 },
        Array.makeBy(count, () => bid(firstActorId, 2, 5)),
      ).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.first));
      expect(result.allocated).toBe(count + 1);
      expect(result.allocations[0]?.allocated).toBe(2);
      expect(result.allocations[1]?.allocated).toBe(1);
    }),
  );

  it.effect("draws half of 200,000 bids at one price by lot", () =>
    Effect.gen(function* () {
      const results = yield* Effect.forEach(
        ["ProRata", "ByLot"] as const,
        (rationing) =>
          Auction.run(
            { supply: count / 2, rationing },
            Array.makeBy(count, () => bid(firstActorId, 1, 5)),
          ),
        { concurrency: 1 },
      );
      Array.forEach(results, (result) => {
        expect(Array.filter(allocated(result), (quantity) => quantity === 1)).toHaveLength(
          count / 2,
        );
      });
    }),
  );
});

describe("mechanism", () => {
  it.effect("asks every bidder for a sealed bid", () =>
    Effect.gen(function* () {
      const result = yield* Choice.run(
        Auction.mechanism({ supply: 1, pricing: Auction.firstRejected }),
        [firstActorId, secondActorId, thirdActorId],
        "bid",
        ({ actor }) => Effect.succeed(bid(actor, 1, actor === secondActorId ? 90 : 50)),
      );
      expect(allocated(result)).toEqual([0, 1, 0]);
      expect(prices(result)[1]).toEqual(Option.some(50));
    }),
  );
});

// A values the item at 75, B at 95 and C at 60.
const truthful = Auction.truthful((bidder) =>
  bidder === firstActorId ? 75 : bidder === secondActorId ? 95 : 60,
);

describe("dutch", () => {
  const clock: Auction.Clock = {
    bidders: [firstActorId, secondActorId, thirdActorId],
    start: 100,
    step: 10,
    floor: 50,
    supply: 2,
  };

  it.effect("sells to each bidder as the price falls to its value", () =>
    Effect.gen(function* () {
      const result = yield* Auction.dutch(clock, truthful);
      expect(result).toEqual({
        sales: [
          { bidder: secondActorId, quantity: 1, price: 90 },
          { bidder: firstActorId, quantity: 1, price: 70 },
        ],
        unsold: 0,
      });
    }),
  );

  it.effect("leaves the supply unsold when the floor is reached", () =>
    Effect.gen(function* () {
      const result = yield* Auction.dutch({ ...clock, floor: 80, supply: 3 }, truthful);
      expect(result.sales).toEqual([{ bidder: secondActorId, quantity: 1, price: 90 }]);
      expect(result.unsold).toBe(2);
    }),
  );

  it.effect("draws between takes at one price that exceed the supply", () =>
    Effect.gen(function* () {
      const twins = Auction.truthful(() => 95);
      const first = yield* Auction.dutch({ ...clock, supply: 1 }, twins).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.first),
      );
      expect(first.sales).toEqual([{ bidder: firstActorId, quantity: 1, price: 90 }]);
      const refused = yield* Auction.dutch({ ...clock, supply: 1 }, twins).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
        Effect.flip,
      );
      expect(refused._tag).toBe("TieUnresolved");
    }),
  );

  it.effect("fills a large take partly when it is drawn last", () =>
    Effect.gen(function* () {
      const result = yield* Auction.dutch(
        { ...clock, supply: 3 },
        Auction.truthful(
          () => 95,
          () => 2,
        ),
      ).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.first));
      expect(result.sales).toEqual([
        { bidder: firstActorId, quantity: 2, price: 90 },
        { bidder: secondActorId, quantity: 1, price: 90 },
      ]);
    }),
  );

  it.effect("rejects answers a Dutch auction does not allow", () =>
    Effect.gen(function* () {
      const stay = yield* Effect.flip(
        Auction.dutch(clock, () => Effect.succeed(Auction.ClockResponse.Stay())),
      );
      expect(stay).toMatchObject({
        bidder: firstActorId,
        reason: { _tag: "NotAnOption", auction: "Dutch", response: "Stay" },
      });
      const tooMany = yield* Effect.flip(
        Auction.dutch(clock, () => Effect.succeed(Auction.ClockResponse.Take({ quantity: 3 }))),
      );
      expect(tooMany).toMatchObject({
        reason: { _tag: "InvalidTake", quantity: 3, remaining: 2 },
      });
    }),
  );
});

describe("english", () => {
  const clock: Auction.Clock = {
    bidders: [firstActorId, secondActorId, thirdActorId],
    start: 50,
    step: 10,
  };

  it.effect("sells to the last bidder in at the price it was left alone at", () =>
    Effect.gen(function* () {
      // C drops out at 70, A at 80; B is alone at 80.
      const result = yield* Auction.english(clock, truthful);
      expect(result).toEqual({
        sales: [{ bidder: secondActorId, quantity: 1, price: 80 }],
        unsold: 0,
      });
    }),
  );

  it.effect("draws between bidders who all drop out at once, at the last price they held", () =>
    Effect.gen(function* () {
      const twins = Auction.truthful((bidder) => (bidder === thirdActorId ? 0 : 75));
      const result = yield* Auction.english(clock, twins).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.first),
      );
      expect(result.sales).toEqual([{ bidder: firstActorId, quantity: 1, price: 70 }]);
    }),
  );

  it.effect("leaves the item unsold when nobody opens", () =>
    Effect.gen(function* () {
      const result = yield* Auction.english(
        clock,
        Auction.truthful(() => 10),
      );
      expect(result).toEqual({ sales: [], unsold: 1 });
    }),
  );

  it.effect("rejects answers an English auction does not allow", () =>
    Effect.gen(function* () {
      const take = yield* Effect.flip(
        Auction.english(clock, () => Effect.succeed(Auction.ClockResponse.Take({ quantity: 1 }))),
      );
      expect(take).toMatchObject({
        bidder: firstActorId,
        reason: { _tag: "NotAnOption", auction: "English", response: "Take" },
      });
    }),
  );
});

/** Why `auction` could not be run. */
const reasonOf = <X, E>(auction: Effect.Effect<X, Auction.InvalidAuction | E>) =>
  Effect.map(Effect.flip(auction), (error) =>
    error instanceof Auction.InvalidAuction ? error.reason : error,
  );

describe("clock settings", () => {
  const clock: Auction.Clock = { bidders: [firstActorId, secondActorId], start: 50, step: 10 };
  it.effect("rejects settings under which neither auction could finish", () =>
    Effect.gen(function* () {
      const settings: ReadonlyArray<Auction.Clock> = [
        { ...clock, step: 0 },
        { ...clock, step: -10 },
        { ...clock, step: Infinity },
        // At 1e20 the next number is 16,384 away.
        { ...clock, start: 1e20 },
        { ...clock, start: NaN },
        { ...clock, bidders: [firstActorId, secondActorId, firstActorId] },
      ];
      const expected = [
        { _tag: "InvalidStep", step: 0 },
        { _tag: "InvalidStep", step: -10 },
        { _tag: "InvalidStep", step: Infinity },
        { _tag: "InvalidStep", step: 10 },
        { _tag: "InvalidStart", start: NaN },
        { _tag: "DuplicateBidder", bidder: firstActorId },
      ];
      const dutch = yield* Effect.forEach(
        settings,
        (setting) => reasonOf(Auction.dutch(setting, truthful)),
        {
          concurrency: 1,
        },
      );
      expect(dutch).toEqual(expected);
      const english = yield* Effect.forEach(
        settings,
        (setting) => reasonOf(Auction.english(setting, truthful)),
        { concurrency: 1 },
      );
      expect(english).toEqual(expected);
    }),
  );

  it.effect("rejects a floor above the opening price and a supply that is not whole", () =>
    Effect.gen(function* () {
      const floor = yield* reasonOf(Auction.dutch({ ...clock, floor: 60 }, truthful));
      expect(floor).toEqual({ _tag: "InvalidFloor", floor: 60, start: 50 });
      const supply = yield* reasonOf(Auction.dutch({ ...clock, supply: 1.5 }, truthful));
      expect(supply).toEqual({ _tag: "InvalidSupply", supply: 1.5, unit: 1 });
    }),
  );
});

describe("errors", () => {
  it("say in words what is wrong", () => {
    const auctions: ReadonlyArray<Auction.InvalidAuctionReason> = [
      { _tag: "InvalidUnit", unit: 0 },
      { _tag: "InvalidSupply", supply: 7, unit: 5 },
      { _tag: "InvalidReserve", reserve: NaN },
      { _tag: "InvalidMinimumBid", minimumBid: 7, unit: 5 },
      { _tag: "InvalidStart", start: NaN },
      { _tag: "InvalidStep", step: 0 },
      { _tag: "InvalidFloor", floor: 60, start: 50 },
      { _tag: "DuplicateBidder", bidder: firstActorId },
    ];
    expect(Array.map(auctions, (reason) => new Auction.InvalidAuction({ reason }).message)).toEqual(
      [
        "the unit must be positive, not 0",
        "the supply must be a positive whole number of units of 5, not 7",
        "the reserve must be a number, not NaN",
        "the minimum bid must be a positive whole number of units of 5, not 7",
        "the opening price must be finite, not NaN",
        "the step must be positive and move the price, not 0",
        "the floor must be finite and at most the opening price 50, not 60",
        "bidder A is listed twice",
      ],
    );
    const rejected: ReadonlyArray<Auction.InvalidBidReason> = [
      { _tag: "InvalidPrice", price: NaN },
      { _tag: "InvalidQuantity", quantity: 7, unit: 5, minimum: 10 },
    ];
    expect(
      Array.map(rejected, (reason, index) => new Auction.InvalidBid({ index, reason }).message),
    ).toEqual([
      "bid 0: the price must be a finite number, not NaN",
      "bid 1: the quantity must be a whole number of units of 5, at least 10, not 7",
    ]);
    const answers: ReadonlyArray<Auction.InvalidClockResponseReason> = [
      { _tag: "NotAnOption", auction: "Dutch", response: "Stay" },
      { _tag: "NotAnOption", auction: "English", response: "Take" },
      { _tag: "InvalidTake", quantity: 3, remaining: 2 },
    ];
    expect(
      Array.map(
        answers,
        (reason) => new Auction.InvalidClockResponse({ bidder: firstActorId, reason }).message,
      ),
    ).toEqual([
      "bidder A: Stay is not an answer in a Dutch auction",
      "bidder A: Take is not an answer in an English auction",
      "bidder A: a take must be a whole number of units from 1 to 2, not 3",
    ]);
  });
});
