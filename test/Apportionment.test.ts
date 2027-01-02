import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";
import { Apportionment, TieBreak } from "../src/index.ts";

const settledBy = (rule: TieBreak.Rule) => Effect.provideService(TieBreak.TieBreak, rule);

describe("methods", () => {
  const four = [100_000, 80_000, 30_000, 20_000];
  const six = [47_000, 16_000, 15_800, 12_000, 6100, 3100];
  const worked: ReadonlyArray<
    readonly [string, Apportionment.Method, ReadonlyArray<number>, number, ReadonlyArray<number>]
  > = [
    // In both, A's and D's equal quotients of 20,000 are both large enough for a seat.
    ["D'Hondt", Apportionment.dHondt, four, 8, [4, 3, 1, 0]],
    ["Sainte-Laguë", Apportionment.sainteLague, four, 8, [3, 3, 1, 1]],
    ["Sainte-Laguë for small parties", Apportionment.sainteLague, [53, 24, 23], 3, [1, 1, 1]],
    // 53 / 1.4, then 53 / 3 = 17.7 beats 24 / 1.4 = 17.1, which beats 23 / 1.4.
    ["modified Sainte-Laguë", Apportionment.modifiedSainteLague, [53, 24, 23], 3, [2, 1, 0]],
    // Quota 10,000: 4, 1, 1, 1, 0 and 0, then the remainders of A, E and B.
    ["Hare", Apportionment.hare, six, 10, [5, 2, 1, 1, 1, 0]],
    // Quota 9,091: 5, 1, 1, 1, 0 and 0, then the remainders of B and C.
    ["Droop", Apportionment.droop, six, 10, [5, 2, 2, 1, 0, 0]],
  ];

  it.effect.each(worked)("shares seats by %s", ([, method, votes, seats, expected]) =>
    Effect.gen(function* () {
      expect(yield* method(votes, seats)).toEqual(expected);
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect("gives nobody a seat without seats or votes", () =>
    Effect.gen(function* () {
      expect(yield* Apportionment.hare([3, 1], 0)).toEqual([0, 0]);
      expect(yield* Apportionment.dHondt([0, 0], 5)).toEqual([0, 0]);
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect("sends a tie for the last seat to the tie rule", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(Apportionment.dHondt([4, 2, 2], 2)).pipe(
        settledBy(TieBreak.refuse),
      );
      expect(refused).toMatchObject({
        context: { _tag: "Seat", method: "D'Hondt" },
        tied: [0, 1, 2],
      });
      expect(yield* Apportionment.dHondt([4, 2, 2], 2).pipe(settledBy(TieBreak.first))).toEqual([
        2, 0, 0,
      ]);
    }),
  );

  it.effect("takes back a seat too many from the smallest remainder", () =>
    Effect.gen(function* () {
      // Three seats at a quota of 10 give 2, 1 and 1, and B has the least left over.
      const method = Apportionment.largestRemainders("ten", () => 10);
      expect(yield* method([25, 11, 14], 3)).toEqual([2, 0, 1]);
    }).pipe(settledBy(TieBreak.refuse)),
  );

  const invalid: ReadonlyArray<readonly [string, Apportionment.Shares, string]> = [
    [
      "half a seat",
      Apportionment.dHondt([1], 0.5),
      "seats must be a whole number from 0 up, not 0.5",
    ],
    [
      "negative votes",
      Apportionment.hare([1, -2], 1),
      "the votes of party 1 must be a finite number from 0 up, not -2",
    ],
    [
      "a divisor of 0",
      Apportionment.highestAverages("nil", (held) => held)([1], 1),
      "nil can't share the seats out by 0",
    ],
    [
      "a quota out of reach",
      Apportionment.largestRemainders("dear", () => 100)([10, 10], 3),
      "dear can't share the seats out by 100",
    ],
    [
      "a quota next to nothing",
      Apportionment.largestRemainders("cheap", () => 1e-320)([10, 10], 3),
      "cheap can't share the seats out by 1e-320",
    ],
  ];

  it.effect.each(invalid)("refuses %s", ([, shares, message]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(shares);
      expect(error).toBeInstanceOf(Apportionment.InvalidApportionment);
      expect(error.message).toBe(message);
    }).pipe(settledBy(TieBreak.refuse)),
  );
});

describe("mixedMember", () => {
  const election = {
    districts: [3, 0],
    votes: [10, 90],
    eligible: [true, true],
    listSeats: 3,
    method: Apportionment.dHondt,
  };

  it.effect("shares only the list seats when the tiers are parallel", () =>
    Effect.gen(function* () {
      const result = yield* Apportionment.mixedMember({ ...election, tiers: "Parallel" });
      expect(result).toEqual({ seats: [3, 3], list: [0, 3], house: 6, overhang: 0 });
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect("keeps the overhang of a party that won more districts than its share", () =>
    Effect.gen(function* () {
      // Of 6 seats the votes give A none and B all.
      const result = yield* Apportionment.mixedMember({ ...election, tiers: "KeepOverhang" });
      expect(result).toEqual({ seats: [3, 6], list: [0, 6], house: 9, overhang: 3 });
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect("grows the house until the overhang is level", () =>
    Effect.gen(function* () {
      // A's third seat is the ninth: 31 / 3 = 10.3, ahead of 69 / 7 = 9.9.
      const result = yield* Apportionment.mixedMember({
        ...election,
        votes: [31, 69],
        tiers: "LevelOverhang",
      });
      expect(result).toEqual({ seats: [3, 6], list: [0, 6], house: 9, overhang: 0 });
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect("stops growing the house at its largest size", () =>
    Effect.gen(function* () {
      // Twice 6 seats: A's first is worth 11, and B's eleventh 89 / 11 = 8.1.
      const result = yield* Apportionment.mixedMember({
        ...election,
        votes: [11, 89],
        tiers: "LevelOverhang",
        largestHouse: 2,
      });
      expect(result).toEqual({ seats: [3, 11], list: [0, 11], house: 14, overhang: 2 });
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect("takes districts won outside the list tier off the top", () =>
    Effect.gen(function* () {
      const outside = {
        districts: [1, 1, 0],
        listSeats: 2,
        votes: [500, 60, 41],
        eligible: [false, true, true],
        method: Apportionment.dHondt,
      };
      const kept = { seats: [1, 2, 1], list: [0, 1, 1], house: 4, overhang: 0 };
      expect(yield* Apportionment.mixedMember({ ...outside, tiers: "KeepOverhang" })).toEqual(kept);
      // An eligible party nobody voted for can't be levelled either.
      expect(
        yield* Apportionment.mixedMember({
          ...outside,
          votes: [0, 60, 41],
          eligible: [true, true, true],
          tiers: "LevelOverhang",
        }),
      ).toEqual(kept);
    }).pipe(settledBy(TieBreak.refuse)),
  );

  it.effect("refuses lists of different lengths and impossible seats", () =>
    Effect.gen(function* () {
      const tiers = "Parallel";
      const short = yield* Effect.flip(
        Apportionment.mixedMember({ ...election, tiers, eligible: [true] }),
      );
      expect(short.message).toBe(
        "districts, votes and eligible must have one entry per party, not 2, 2, 1",
      );
      const negative = yield* Effect.flip(
        Apportionment.mixedMember({ ...election, tiers, districts: [3, -1] }),
      );
      expect(negative.message).toBe("seats must be a whole number from 0 up, not -1");
    }).pipe(settledBy(TieBreak.refuse)),
  );
});
