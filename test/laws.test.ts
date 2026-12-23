// Invariants that hold for every election and auction, checked on generated
// inputs. Worked examples are in each module's own test file.
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { Auction, Choice, TieBreak, Vote } from "../src/index.ts";

const integer = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const sum = (values: ReadonlyArray<number>) => Arr.reduce(values, 0, (x, y) => x + y);

const settledBy = (rule: TieBreak.Rule) => Effect.provideService(TieBreak.TieBreak, rule);

// --- Elections ---------------------------------------------------------------

const ids = Arr.map(["a", "b", "c", "d", "e"], (id) => Choice.AlternativeId(id));
const candidates = Arr.map(ids, (id) => ({ id, name: id }));
const favourite = Choice.AlternativeId("a");

const candidate = Arbitrary.map(integer(0, ids.length - 1), (i) => ids[i] ?? favourite);
/** A ranking of some of the candidates, possibly none. */
const ballot = Arbitrary.map(Arbitrary.array(candidate, { maxLength: 8 }), Arr.dedupe);
const ballots = Arbitrary.array(ballot, { maxLength: 40 });
/** Ballots, each with a key to reorder them by. */
const keyed = Arbitrary.array(Arbitrary.all([integer(0, 1000), ballot]), { maxLength: 40 });
/** The candidates in some order. */
const permutation = Arbitrary.map(
  Arbitrary.array(integer(0, 1000), { minLength: ids.length, maxLength: ids.length }),
  (keys) =>
    Arr.map(
      Arr.sort(
        Arr.zip(keys, ids),
        Order.mapInput(Order.Number, ([key]: readonly [number, Choice.AlternativeId]) => key),
      ),
      ([, id]) => id,
    ),
);
const seats = integer(1, 3);

const surplusMethods: ReadonlyArray<Vote.SurplusMethod> = [
  "LastBundle",
  "Inclusive",
  "WeightedInclusive",
];

/** Every ranked method, for one or more seats. */
const methods: ReadonlyArray<Vote.Method> = [
  Vote.plurality,
  Vote.borda,
  ...Arr.map(
    surplusMethods,
    (surplus): Vote.Method =>
      (election, votes) =>
        Vote.stv(election, votes, { surplus, exclusion: "ByTransferValue" }),
  ),
];

const quotas = [NaN, Infinity, -Infinity, 1e300, 2 ** 53, 0.5, 1, 7];

/** Counts `votes` by every ranked method. */
const countAll = (seatsToFill: number, votes: ReadonlyArray<Vote.Ballot>) =>
  Effect.forEach(
    methods,
    (method) => Effect.result(method({ seats: seatsToFill, candidates }, votes)),
    { concurrency: 1 },
  );

/**
 * Who each method elected, `renamed`, or why it failed. Candidates elected at
 * one count with equal totals are in ballot-paper order, so this leaves out
 * the order of election.
 */
const winners = (renamed: (id: Choice.AlternativeId) => Choice.AlternativeId) =>
  Arr.map(
    Result.match({
      onFailure: (error: Vote.InvalidElection | TieBreak.TieUnresolved) => [error._tag],
      onSuccess: (result: Vote.Result) => Arr.sort(Arr.map(result.elected, renamed), Order.String),
    }),
  );

describe("elections", () => {
  it.effect.prop("anonymity: the order of the ballots does not matter", { keyed, seats }, (_) =>
    Effect.gen(function* () {
      const reordered = Arr.sort(
        _.keyed,
        Order.mapInput(Order.Number, ([key]: readonly [number, Vote.Ballot]) => key),
      );
      const before = yield* countAll(
        _.seats,
        Arr.map(_.keyed, ([, votes]) => votes),
      );
      const after = yield* countAll(
        _.seats,
        Arr.map(reordered, ([, votes]) => votes),
      );
      expect(after).toEqual(before);
    }).pipe(settledBy(TieBreak.first)),
  );

  it.effect.prop(
    "neutrality: renaming the candidates renames the winners",
    {
      ballots,
      permutation,
      seats,
    },
    (_) =>
      Effect.gen(function* () {
        const rename = (id: Choice.AlternativeId) => _.permutation[ids.indexOf(id)] ?? id;
        const before = winners(rename)(yield* countAll(_.seats, _.ballots));
        const after = winners((id) => id)(
          yield* countAll(
            _.seats,
            Arr.map(_.ballots, (votes) => Arr.map(votes, rename)),
          ),
        );
        expect(after).toEqual(before);
      }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect.prop(
    "conservation: every formal vote is held or set aside at every count",
    {
      ballots,
      seats,
    },
    (_) =>
      Effect.gen(function* () {
        const elections = yield* Effect.forEach(
          surplusMethods,
          (surplus) => Vote.stv({ seats: _.seats, candidates }, _.ballots, { surplus }),
          { concurrency: 1 },
        );
        const runoff = yield* Vote.instantRunoff()({ seats: 1, candidates }, _.ballots);
        Arr.forEach([...elections, runoff], (result) => {
          expect(
            Arr.map(
              result.counts,
              (count) => sum(Arr.map(ids, (id) => count.totals[id] ?? 0)) + count.setAside,
            ),
          ).toEqual(Arr.map(result.counts, () => result.formal));
        });
        Arr.forEach(elections, (result) => {
          expect(result.elected).toHaveLength(_.seats);
          expect(Arr.intersection(result.elected, result.excluded)).toEqual([]);
          expect(result.counts.at(-1)?.elected.length).toBeGreaterThan(0);
        });
      }).pipe(settledBy(TieBreak.first)),
  );

  it.effect.prop("majority: more than half the first preferences wins", { ballots }, (_) =>
    Effect.gen(function* () {
      const votes = [..._.ballots, ...Arr.replicate([favourite], _.ballots.length + 1)];
      const results = yield* Effect.forEach(
        [Vote.firstPastThePost, Vote.instantRunoff()],
        (method) => method({ seats: 1, candidates }, votes),
        { concurrency: 1 },
      );
      expect(Arr.map(results, (result) => result.elected)).toEqual([[favourite], [favourite]]);
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect.prop(
    "monotonicity: raising the winner on a ballot does not unseat it",
    {
      ballots,
      raised: integer(0, 39),
    },
    (_) =>
      Effect.forEach(
        [Vote.plurality, Vote.borda],
        (method) =>
          Effect.gen(function* () {
            const election = { seats: 1, candidates };
            const before = yield* method(election, _.ballots);
            const after = yield* method(
              election,
              Arr.map(_.ballots, (votes, index) =>
                index === _.raised ? Arr.dedupe([...before.elected, ...votes]) : votes,
              ),
            );
            expect(after.elected).toEqual(before.elected);
          }),
        { concurrency: 1, discard: true },
      ).pipe(settledBy(TieBreak.first)),
  );

  it.effect.prop(
    "approval: the order and unknown names on a ballot do not matter",
    {
      ballots,
      seats,
    },
    (_) =>
      Effect.gen(function* () {
        const election = { seats: _.seats, candidates };
        const unknown = Choice.AlternativeId("nobody");
        const before = yield* Vote.approval(
          election,
          Arr.map(_.ballots, (votes) => HashSet.fromIterable(votes)),
        );
        const after = yield* Vote.approval(
          election,
          Arr.map(_.ballots, (votes) => HashSet.fromIterable([unknown, ...Arr.reverse(votes)])),
        );
        expect(after).toEqual(before);
      }).pipe(settledBy(TieBreak.first)),
  );

  it.effect.prop(
    "validity: any quota counts, or fails as an invalid election",
    {
      ballots,
      seats,
      quota: Arbitrary.map(integer(0, quotas.length - 1), (i) => quotas[i] ?? 0),
      small: integer(-2, 6),
      fraction: integer(1, 4),
    },
    (_) =>
      Effect.forEach(
        [_.quota, _.small / _.fraction],
        (quota) =>
          Effect.gen(function* () {
            const counted = yield* Effect.result(
              Vote.stv({ seats: _.seats, candidates }, _.ballots, { quota: () => quota }),
            );
            expect(Result.isSuccess(counted)).toBe(Number.isSafeInteger(quota) && quota > 0);
          }),
        { concurrency: 1, discard: true },
      ).pipe(settledBy(TieBreak.first)),
  );
});

// --- Auctions ----------------------------------------------------------------

const bidders = Arr.map(["x", "y", "z"], (id) => Choice.ActorId(id));

const bids = Arbitrary.array(
  Arbitrary.map(
    Arbitrary.all([integer(1, 9), integer(1, 6)]),
    ([quantity, price]): Auction.Bid => ({ bidder: Choice.ActorId("x"), quantity, price }),
  ),
  { maxLength: 30 },
);

const rules: ReadonlyArray<Pick<Auction.Auction, "better" | "rationing">> = [
  { better: "Highest", rationing: "ProRata" },
  { better: "Highest", rationing: "ByLot" },
  { better: "Lowest", rationing: "ProRata" },
  { better: "Lowest", rationing: "ByLot" },
];

describe("sealed-bid auctions", () => {
  it.effect.prop(
    "clearing: the best bids fill first, up to the supply",
    {
      bids,
      supply: integer(1, 60),
    },
    (_) =>
      Effect.forEach(
        rules,
        (rule) =>
          Effect.gen(function* () {
            const result = yield* Auction.run(
              { ...rule, supply: _.supply, pricing: Auction.uniform },
              _.bids,
            );
            const allocated = Arr.map(result.allocations, (a) => a.allocated);
            expect(sum(allocated)).toBe(result.allocated);
            expect(result.allocated).toBe(Math.min(_.supply, result.demand));
            expect(Option.isSome(result.marginalPrice)).toBe(Arr.isReadonlyArrayNonEmpty(_.bids));
            const clearing = Option.getOrElse(result.marginalPrice, () => 0);
            const isBetter = (price: number) =>
              rule.better === "Highest" ? price > clearing : price < clearing;
            Arr.forEach(result.allocations, ({ bid, allocated: got, price }) => {
              expect(got).toBeLessThanOrEqual(bid.quantity);
              // A bid better than the clearing price is filled; a worse one gets nothing.
              const atMargin = bid.price === clearing;
              expect(got).toBe(atMargin ? got : isBetter(bid.price) ? bid.quantity : 0);
              expect(price).toEqual(got > 0 ? Option.some(clearing) : Option.none());
            });
          }),
        { concurrency: 1, discard: true },
      ).pipe(settledBy(TieBreak.first)),
  );
});

describe("clock auctions", () => {
  const steps = [-1, 0, NaN, Infinity, 0.5, 1, 3];

  it.effect.prop(
    "termination: any clock ends, or fails as an invalid auction",
    {
      start: integer(-5, 20),
      floor: integer(-5, 20),
      step: Arbitrary.map(integer(0, steps.length - 1), (i) => steps[i] ?? 0),
      supply: integer(0, 3),
      values: Arbitrary.array(integer(-5, 25), { minLength: 3, maxLength: 3 }),
    },
    (_) =>
      Effect.gen(function* () {
        const turns = yield* Ref.make(0);
        const value = (bidder: Choice.ActorId) => _.values[bidders.indexOf(bidder)] ?? 0;
        // Prices span at most 30, in steps of at least a half, for 3 bidders.
        const agent: Choice.Agent<Auction.ClockPrompt, Auction.ClockResponse, "TooManyTurns"> = (
          turn,
        ) =>
          Effect.flatMap(
            Ref.updateAndGet(turns, (n) => n + 1),
            (n) => (n > 200 ? Effect.fail("TooManyTurns" as const) : Auction.truthful(value)(turn)),
          );
        const clock = { bidders, start: _.start, step: _.step, floor: _.floor, supply: _.supply };
        const isSteady = Number.isFinite(_.step) && _.step > 0;
        const dutch = yield* Effect.result(Auction.dutch(clock, agent));
        expect(Result.isSuccess(dutch)).toBe(isSteady && _.floor <= _.start && _.supply > 0);
        yield* Ref.set(turns, 0);
        const english = yield* Effect.result(Auction.english(clock, agent));
        expect(Result.isSuccess(english)).toBe(isSteady);
      }).pipe(settledBy(TieBreak.first)),
  );
});
