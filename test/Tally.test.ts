import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";
import { Tally, TieBreak } from "../src/index.ts";

const refusing = Effect.provideService(TieBreak.TieBreak, TieBreak.refuse);

const ballot = (weight: number, ...ranking: ReadonlyArray<number>): Tally.Ballot => ({
  weight,
  ranking,
});

describe("scoring counts", () => {
  it.effect("adds up weights, not ballots", () =>
    Effect.gen(function* () {
      const result = yield* Tally.plurality({ candidates: 3, seats: 2 }, [
        ballot(0.5, 0, 1),
        ballot(0.25, 0),
        ballot(2.5, 1, 0),
        ballot(1, 2),
        ballot(9),
      ]);
      expect(result).toEqual({ elected: [1, 2], rounds: [[0.75, 2.5, 1]] });
    }).pipe(refusing),
  );

  it.effect("gives an approval for every candidate approved of", () =>
    Effect.gen(function* () {
      const result = yield* Tally.approval({ candidates: 3, seats: 1 }, [
        { weight: 2, approved: [0, 2] },
        { weight: 1.5, approved: [2, 1] },
      ]);
      expect(result).toEqual({ elected: [2], rounds: [[2, 1.5, 3.5]] });
    }).pipe(refusing),
  );

  it.effect("gives Borda points by place, and none to a candidate left out", () =>
    Effect.gen(function* () {
      const result = yield* Tally.borda({ candidates: 3, seats: 1 }, [
        ballot(2, 0, 1, 2),
        ballot(3, 1),
      ]);
      expect(result).toEqual({ elected: [1], rounds: [[4, 8, 0]] });
    }).pipe(refusing),
  );

  it.effect("sends a tie for the last seat to the tie rule", () =>
    Effect.gen(function* () {
      const count = Tally.plurality({ candidates: 3, seats: 2 }, [
        ballot(1, 0),
        ballot(2, 1),
        ballot(1, 2),
      ]);
      expect(yield* Effect.flip(count)).toMatchObject({
        context: { _tag: "Seat", method: "plurality" },
        tied: [0, 2],
      });
    }).pipe(refusing),
  );
});

describe("twoRound", () => {
  it.effect("stops at a majority", () =>
    Effect.gen(function* () {
      expect(yield* Tally.twoRound(3, [ballot(3, 2), ballot(2, 0), ballot(0.5, 1)])).toEqual({
        elected: [2],
        rounds: [[2, 0.5, 3]],
      });
      expect(yield* Tally.twoRound(1, [])).toEqual({ elected: [0], rounds: [[0]] });
    }).pipe(refusing),
  );

  it.effect("sends the top two to a second round on the same ballots", () =>
    Effect.gen(function* () {
      const first = [ballot(4, 0, 1), ballot(3, 1, 0), ballot(2, 2, 1, 0)];
      expect(yield* Tally.twoRound(3, first)).toEqual({
        elected: [1],
        rounds: [
          [4, 3, 2],
          [4, 5, 0],
        ],
      });
    }).pipe(refusing),
  );

  it.effect("counts the second round on its own ballots when given them", () =>
    Effect.gen(function* () {
      const first = [ballot(4, 0), ballot(3, 1), ballot(2, 2)];
      const second = [ballot(1, 2, 0, 1), ballot(3, 1)];
      expect(yield* Tally.twoRound(3, first, second)).toEqual({
        elected: [1],
        rounds: [
          [4, 3, 2],
          [1, 3, 0],
        ],
      });
      const invalid = yield* Effect.flip(Tally.twoRound(3, first, [ballot(1, 3)]));
      expect(invalid).toBeInstanceOf(Tally.InvalidCount);
    }).pipe(refusing),
  );
});

describe("instantRunoff", () => {
  it.effect("excludes the lowest until somebody has a majority of the votes left", () =>
    Effect.gen(function* () {
      const result = yield* Tally.instantRunoff(4, [
        ballot(4, 0),
        ballot(3, 1),
        // Skips candidate 3, who is out first, and then runs out.
        ballot(2, 2, 3, 1),
        ballot(1, 3),
      ]);
      expect(result).toEqual({
        elected: [1],
        rounds: [
          [4, 3, 2, 1],
          [4, 3, 2, 0],
          [4, 5, 0, 0],
        ],
      });
    }).pipe(refusing),
  );

  it.effect("looks back as far as it is told to when the lowest are tied", () =>
    Effect.gen(function* () {
      // Candidates 1 and 2 tie on 6 in the second round; 1 had 5 to 6 in the first.
      const ballots = [
        ballot(9, 0),
        ballot(5, 1, 2),
        ballot(6, 2),
        ballot(1, 3, 1),
        ballot(1, 3, 0),
      ];
      expect(yield* Tally.instantRunoff(4, ballots)).toEqual({
        elected: [2],
        rounds: [
          [9, 5, 6, 2],
          [10, 6, 6, 0],
          [10, 0, 11, 0],
        ],
      });
      const refused = yield* Effect.flip(Tally.instantRunoff(4, ballots, { lookBack: 0 }));
      expect(refused).toMatchObject({ context: { _tag: "Exclusion", count: 2 }, tied: [1, 2] });
    }).pipe(refusing),
  );

  it.effect("lets the tie rule choose when nobody has a vote", () =>
    Effect.gen(function* () {
      const count = Tally.instantRunoff(2, [ballot(1)]);
      expect(yield* Effect.flip(count)).toMatchObject({ tied: [0, 1] });
    }).pipe(refusing),
  );
});

describe("stv", () => {
  it.effect("passes on a surplus at a fraction of each ballot's value", () =>
    Effect.gen(function* () {
      const result = yield* Tally.stv(
        { candidates: 3, seats: 2 },
        [ballot(12, 0, 1), ballot(3, 0), ballot(6, 1), ballot(9, 2)],
        { quota: () => 10 },
      );
      // Candidate 0's surplus is a third of their votes, so the 12 go on as 4.
      expect(result).toEqual({
        elected: [0, 1],
        quota: 10,
        rounds: [
          [15, 6, 9],
          [0, 10, 9],
        ],
      });
    }).pipe(refusing),
  );

  it.effect("excludes the lowest, and elects the last candidates left without a quota", () =>
    Effect.gen(function* () {
      const result = yield* Tally.stv(
        { candidates: 3, seats: 2 },
        [ballot(4, 0), ballot(3, 1), ballot(2, 2, 1)],
        { quota: Tally.hareQuota },
      );
      expect(result).toEqual({
        elected: [1, 0],
        quota: 4.5,
        rounds: [
          [4, 3, 2],
          [4, 5, 0],
        ],
      });
    }).pipe(refusing),
  );

  it.effect("keeps an exact tie for the last seat below the default quota", () =>
    Effect.gen(function* () {
      const count = Tally.stv({ candidates: 2, seats: 1 }, [ballot(1, 0), ballot(1, 1)]);
      expect(yield* Effect.flip(count)).toMatchObject({
        context: { _tag: "Exclusion", count: 1 },
        tied: [0, 1],
      });
    }).pipe(refusing),
  );
});

describe("InvalidCount", () => {
  const two = { candidates: 2, seats: 1 };
  const invalid: ReadonlyArray<readonly [string, Tally.Count, string]> = [
    [
      "no candidates",
      Tally.instantRunoff(0, []),
      "candidates must be a positive whole number, not 0",
    ],
    [
      "no seats",
      Tally.plurality({ candidates: 2, seats: 0 }, []),
      "seats must be a positive whole number, not 0",
    ],
    [
      "more seats than candidates",
      Tally.stv({ candidates: 2, seats: 3 }, []),
      "2 candidates can't fill 3 seats",
    ],
    [
      "a negative weight",
      Tally.plurality(two, [ballot(1, 0), ballot(-1, 0)]),
      "the weight of ballot 1 must be a finite number from 0 up, not -1",
    ],
    [
      "an unknown candidate",
      Tally.borda(two, [ballot(1, 0, 2)]),
      "ballot 0 names candidate 2, who isn't standing or is already on it",
    ],
    [
      "a repeated candidate",
      Tally.approval(two, [{ weight: 1, approved: [1, 1] }]),
      "ballot 0 names candidate 1, who isn't standing or is already on it",
    ],
    [
      "a quota that isn't a number",
      Tally.stv(two, [], { quota: () => NaN }),
      "the quota must be a finite number from 0 up, not NaN",
    ],
  ];

  it.effect.each(invalid)("refuses %s", ([, count, message]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(count);
      expect(error).toBeInstanceOf(Tally.InvalidCount);
      expect(error.message).toBe(message);
    }).pipe(refusing),
  );
});
