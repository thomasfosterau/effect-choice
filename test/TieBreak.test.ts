import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Record from "effect/Record";
import { describe, expect } from "vite-plus/test";
import { TieBreak } from "../src/index.ts";

const context: TieBreak.TieContext = { _tag: "Other", description: "a test tie" };

describe("TieUnresolved", () => {
  it("says in words what the tie was about", () => {
    const contexts: ReadonlyArray<TieBreak.TieContext> = [
      { _tag: "Exclusion", count: 7 },
      { _tag: "SurplusOrder", count: 3 },
      { _tag: "Quota", count: 1 },
      { _tag: "Seat", method: "borda" },
      { _tag: "ProRataRounding", price: 4 },
      { _tag: "Rationing", price: 4 },
      { _tag: "DutchTakes", price: 90 },
      { _tag: "EnglishAllOut", price: 80 },
    ];
    expect(
      Array.map(
        contexts,
        (about) => new TieBreak.TieUnresolved({ context: about, tied: [] }).message,
      ),
    ).toEqual([
      "0 tied: exclusion at count 7",
      "0 tied: largest surplus at count 3",
      "0 tied: more candidates at quota than vacancies at count 1",
      "0 tied: most points for a seat under borda",
      "0 tied: rounding at the marginal price 4",
      "0 tied: rationing at the marginal price 4",
      "0 tied: takes at 90",
      "0 tied: all out at 80",
    ]);
  });
});

describe("choose", () => {
  it.effect("needs no rule for a single value", () =>
    Effect.gen(function* () {
      const only = yield* TieBreak.choose(["a"], context).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
      );
      expect(only).toBe("a");
    }),
  );

  it.effect("draws lots from the secure source by default, whatever the seed", () =>
    Effect.gen(function* () {
      const draw = TieBreak.choose(["a", "b", "c", "d"], context).pipe(Random.withSeed(1));
      // 64 draws of one value have a chance of 4^-63.
      const drawn = yield* Effect.forEach(Array.range(1, 64), () => draw, { concurrency: 1 });
      expect(Array.dedupe(drawn).length).toBeGreaterThan(1);
      // Zero bytes always draw the first value.
      const zeros = yield* draw.pipe(
        Effect.provideService(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size)),
        ),
      );
      expect(zeros).toBe("a");
    }),
  );

  it.effect("draws seeded lots reproducibly under a seed", () =>
    Effect.gen(function* () {
      const draw = TieBreak.choose(["a", "b", "c", "d"], context).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.seededLot),
      );
      const once = yield* Effect.forEach(
        [1, 2, 3, 4, 5, 6],
        (seed) => draw.pipe(Random.withSeed(seed)),
        { concurrency: 1 },
      );
      const again = yield* Effect.forEach(
        [1, 2, 3, 4, 5, 6],
        (seed) => draw.pipe(Random.withSeed(seed)),
        { concurrency: 1 },
      );
      expect(once).toEqual(again);
      expect(Array.dedupe(once).length).toBeGreaterThan(1);
    }),
  );

  it.effect("takes the first value, or refuses, when told to", () =>
    Effect.gen(function* () {
      const first = yield* TieBreak.choose(["a", "b"], context).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.first),
      );
      expect(first).toBe("a");
      const refused = yield* TieBreak.choose(["a", "b"], context).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
        Effect.flip,
      );
      expect(refused).toMatchObject({ context, tied: ["a", "b"] });
      expect(refused.message).toBe("2 tied: a test tie");
    }),
  );
});

describe("draw", () => {
  const people = ["a", "b", "c", "d"];
  const { choose } = TieBreak.first;

  it.effect("asks no rule when everything fits, one is left or nothing is", () =>
    Effect.gen(function* () {
      const drawn = yield* Effect.all(
        [
          TieBreak.draw(people, { amount: 4, context }),
          TieBreak.draw(["a"], { amount: 1, context, size: () => 3 }),
          TieBreak.draw(people, { amount: 0, context }),
        ],
        { concurrency: 1 },
      );
      expect(drawn).toEqual([people, ["a"], []]);
    }).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.refuse)),
  );

  it.effect("stops once the amount is used up, with or without an order", () =>
    Effect.gen(function* () {
      const sizes = TieBreak.draw([3, 1, 2, 5], { amount: 5, context, size: (count) => count });
      const drawn = yield* Effect.forEach(
        [TieBreak.first, { choose }],
        (rule) => Effect.provideService(sizes, TieBreak.TieBreak, rule),
        { concurrency: 1 },
      );
      expect(drawn).toEqual([
        [3, 1, 2],
        [3, 1, 2],
      ]);
    }),
  );

  it.effect("refuses with every tied value", () =>
    Effect.gen(function* () {
      const refused = yield* TieBreak.draw(people, { amount: 2, context }).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
        Effect.flip,
      );
      expect(refused).toMatchObject({ context, tied: people });
    }),
  );

  it.effect("draws every pair about equally often by lot", () =>
    Effect.gen(function* () {
      const pairs = yield* Effect.forEach(
        Array.range(1, 6000),
        () => TieBreak.draw(people, { amount: 2, context }),
        { concurrency: 1 },
      );
      const counts = Array.map(
        Record.values(Array.groupBy(pairs, (pair) => pair.join(""))),
        (group) => group.length,
      );
      // Twelve ordered pairs, 500 each on average with a standard deviation of 21.
      expect(counts).toHaveLength(12);
      Array.forEach(counts, (count) => {
        expect(Math.abs(count - 500)).toBeLessThan(150);
      });
    }).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.seededLot), Random.withSeed(1)),
  );
});

describe("highest", () => {
  const scores: Record<string, number> = { a: 5, b: 9, c: 5, d: 5 };
  const take = (amount: number) =>
    TieBreak.highest(["a", "b", "c", "d"], {
      amount,
      score: (name) => scores[name] ?? 0,
      context,
    });

  it.effect("asks the rule only when the last places are tied", () =>
    Effect.gen(function* () {
      expect(yield* take(0)).toEqual([]);
      expect(yield* take(1)).toEqual(["b"]);
      expect(yield* take(4)).toEqual(["b", "a", "c", "d"]);
      expect(yield* take(9)).toEqual(["b", "a", "c", "d"]);
      expect(yield* Effect.flip(take(3))).toMatchObject({ context, tied: ["a", "c", "d"] });
    }).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.refuse)),
  );

  it.effect("fills the last places by the rule", () =>
    Effect.gen(function* () {
      expect(yield* take(3)).toEqual(["b", "a", "c"]);
    }).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.first)),
  );
});
