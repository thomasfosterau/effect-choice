import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import { describe, expect } from "vite-plus/test";
import { Choice, TieBreak, Vote } from "../src/index.ts";

const firstAlternativeId = Choice.AlternativeId("a");
const secondAlternativeId = Choice.AlternativeId("b");
const thirdAlternativeId = Choice.AlternativeId("c");
const fourthAlternativeId = Choice.AlternativeId("d");
const fifthAlternativeId = Choice.AlternativeId("e");
const sixthAlternativeId = Choice.AlternativeId("f");
const candidates = (...ids: ReadonlyArray<Choice.AlternativeId>) =>
  Array.map(ids, (id) => ({ id, name: id.toUpperCase() }));
const times = (count: number, ballot: Vote.Ballot) => Array.replicate(ballot, count);

/** Hare-Clark's rules: last bundle, exclusions by transfer value. */
const lastBundle: Vote.Rules = { surplus: "LastBundle", exclusion: "ByTransferValue" };

describe("quotas", () => {
  it("rounds the Droop quota down and adds one", () => {
    expect(Vote.droopQuota(11, 2)).toBe(4);
    expect(Vote.droopQuota(100, 4)).toBe(21);
    expect(Vote.droopQuota(60_000, 6)).toBe(8572);
  });

  it("rounds the Hare quota up", () => {
    expect(Vote.hareQuota(11, 2)).toBe(6);
    expect(Vote.hareQuota(100, 4)).toBe(25);
  });
});

describe("InvalidElection", () => {
  it("says in words why the election cannot be counted", () => {
    const reasons: ReadonlyArray<Vote.InvalidElectionReason> = [
      { _tag: "InvalidSeats", seats: 0 },
      { _tag: "NotSingleSeat", method: "instant runoff", seats: 2 },
      { _tag: "DuplicateCandidate", id: firstAlternativeId },
      { _tag: "TooFewCandidates", candidates: 1, seats: 2 },
      { _tag: "InvalidMinimumPreferences", minimumPreferences: 1.5 },
      { _tag: "InvalidQuota", quota: NaN },
    ];
    expect(Array.map(reasons, (reason) => new Vote.InvalidElection({ reason }).message)).toEqual([
      "the seats must be a positive whole number, not 0",
      "instant runoff fills a single seat, not 2",
      "candidate a is listed twice",
      "there are fewer candidates (1) than seats (2)",
      "the minimum preferences must be a positive whole number, not 1.5",
      "the quota must be a positive whole number, not NaN",
    ]);
  });
});

describe("validPreferences", () => {
  it("stops at the first unknown or repeated candidate", () => {
    const known = [firstAlternativeId, secondAlternativeId, thirdAlternativeId];
    expect(
      Vote.validPreferences([firstAlternativeId, secondAlternativeId, thirdAlternativeId], known),
    ).toEqual([firstAlternativeId, secondAlternativeId, thirdAlternativeId]);
    expect(
      Vote.validPreferences(
        [firstAlternativeId, secondAlternativeId, firstAlternativeId, thirdAlternativeId],
        known,
      ),
    ).toEqual([firstAlternativeId, secondAlternativeId]);
    expect(
      Vote.validPreferences([firstAlternativeId, fourthAlternativeId, secondAlternativeId], known),
    ).toEqual([firstAlternativeId]);
    expect(Vote.validPreferences([fourthAlternativeId, firstAlternativeId], known)).toEqual([]);
  });
});

describe("stv", () => {
  it.effect("transfers the last bundle at the surplus over its continuing papers", () =>
    Effect.gen(function* () {
      const result = yield* Vote.stv(
        {
          seats: 2,
          candidates: candidates(firstAlternativeId, secondAlternativeId, thirdAlternativeId),
        },
        [
          ...times(4, [firstAlternativeId, secondAlternativeId]),
          ...times(2, [firstAlternativeId, thirdAlternativeId]),
          ...times(2, [secondAlternativeId]),
          ...times(3, [thirdAlternativeId, secondAlternativeId]),
        ],
        lastBundle,
      );
      expect(result.formal).toBe(11);
      expect(result.quota).toBe(4);
      expect(Array.map(result.counts, (count) => count.totals)).toEqual([
        { a: 6, b: 2, c: 3 },
        // a's surplus of 2 over 6 papers: b gets floor(4/3), c floor(2/3).
        { a: 4, b: 3, c: 3 },
        // b and c tie on 3, but b was lower at count 1, so b is excluded:
        // first the papers worth 1, then those worth 1/3. All exhaust.
        { a: 4, b: 1, c: 3 },
        { a: 4, b: 0, c: 3 },
      ]);
      expect(result.counts[1]?.action).toEqual({
        _tag: "Surplus",
        candidate: firstAlternativeId,
        transferValue: Option.some(Rational.makeUnsafe(1n, 3n)),
      });
      expect(Array.map(result.counts, (count) => count.setAside)).toEqual([0, 1, 3, 4]);
      expect(result.elected).toEqual([firstAlternativeId, thirdAlternativeId]);
      expect(result.excluded).toEqual([secondAlternativeId]);
      expect(result.counts[0]?.elected).toEqual([firstAlternativeId]);
      expect(result.counts[3]?.elected).toEqual([thirdAlternativeId]);
    }).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.refuse)),
  );

  it.effect("caps the transfer value at the value the last bundle arrived at", () =>
    Effect.gen(function* () {
      // Quota 7. a's surplus of 3 has only 2 continuing papers, so they go
      // at the value 1 they arrived at, not 3/2, and 1 vote is set aside.
      const result = yield* Vote.stv(
        {
          seats: 3,
          candidates: candidates(
            firstAlternativeId,
            secondAlternativeId,
            thirdAlternativeId,
            fourthAlternativeId,
          ),
        },
        [
          ...times(2, [firstAlternativeId, secondAlternativeId, thirdAlternativeId]),
          ...times(8, [firstAlternativeId]),
          ...times(6, [secondAlternativeId, fourthAlternativeId]),
          ...times(5, [thirdAlternativeId]),
          ...times(3, [fourthAlternativeId]),
        ],
        lastBundle,
      );
      expect(result.quota).toBe(7);
      const surpluses = Array.filter(result.counts, (count) => count.action._tag === "Surplus");
      expect(Array.map(surpluses, (count) => count.action)).toEqual([
        {
          _tag: "Surplus",
          candidate: firstAlternativeId,
          transferValue: Option.some(Rational.makeUnsafe(1n, 1n)),
        },
        {
          _tag: "Surplus",
          candidate: secondAlternativeId,
          transferValue: Option.some(Rational.makeUnsafe(1n, 2n)),
        },
      ]);
      expect(Array.map(surpluses, (count) => count.setAside)).toEqual([1, 1]);
      expect(result.elected).toEqual([firstAlternativeId, secondAlternativeId, thirdAlternativeId]);
    }).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.refuse)),
  );

  it.effect("elects the remaining candidates once they are no more than the vacancies", () =>
    Effect.gen(function* () {
      const result = yield* Vote.stv(
        {
          seats: 2,
          candidates: candidates(firstAlternativeId, secondAlternativeId, thirdAlternativeId),
        },
        [
          ...times(3, [firstAlternativeId]),
          ...times(2, [secondAlternativeId]),
          ...times(1, [thirdAlternativeId]),
        ],
        lastBundle,
      );
      expect(result.quota).toBe(3);
      expect(result.elected).toEqual([firstAlternativeId, secondAlternativeId]);
      expect(result.excluded).toEqual([thirdAlternativeId]);
    }),
  );

  it.effect("treats ballots with too few valid preferences as informal", () =>
    Effect.gen(function* () {
      const result = yield* Vote.stv(
        {
          seats: 2,
          candidates: candidates(firstAlternativeId, secondAlternativeId, thirdAlternativeId),
        },
        [
          [firstAlternativeId, secondAlternativeId],
          [firstAlternativeId],
          [fourthAlternativeId, firstAlternativeId, secondAlternativeId],
          [secondAlternativeId, secondAlternativeId],
          [thirdAlternativeId, firstAlternativeId, secondAlternativeId],
        ],
        { ...lastBundle, minimumPreferences: 2 },
      );
      expect(result.formal).toBe(2);
      expect(result.informal).toBe(3);
    }),
  );

  it.effect("settles a tie with no history by the tie rule", () =>
    Effect.gen(function* () {
      const election = {
        seats: 1,
        candidates: candidates(firstAlternativeId, secondAlternativeId, thirdAlternativeId),
      };
      const ballots = [
        [firstAlternativeId],
        [secondAlternativeId],
        [thirdAlternativeId, firstAlternativeId],
      ];
      const first = yield* Vote.stv(election, ballots, lastBundle).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.first),
      );
      // a, b and c tie on 1; `first` excludes a, whose paper exhausts.
      expect(first.excluded[0]).toBe(firstAlternativeId);
      const refused = yield* Vote.stv(election, ballots, lastBundle).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
        Effect.flip,
      );
      expect(refused).toMatchObject({
        _tag: "TieUnresolved",
        context: { _tag: "Exclusion", count: 2 },
        tied: [firstAlternativeId, secondAlternativeId, thirdAlternativeId],
      });
      expect(refused.message).toBe("3 tied: exclusion at count 2");
    }),
  );

  it.effect("rejects an election that cannot be counted", () =>
    Effect.gen(function* () {
      const errors = yield* Effect.forEach(
        [
          { seats: 0, candidates: candidates(firstAlternativeId, secondAlternativeId) },
          { seats: 3, candidates: candidates(firstAlternativeId, secondAlternativeId) },
          { seats: 1, candidates: candidates(firstAlternativeId, firstAlternativeId) },
        ],
        (election) => Effect.flip(Vote.stv(election, [], lastBundle)),
        { concurrency: 1 },
      );
      expect(errors).toMatchObject([
        { reason: { _tag: "InvalidSeats", seats: 0 } },
        { reason: { _tag: "TooFewCandidates", candidates: 2, seats: 3 } },
        { reason: { _tag: "DuplicateCandidate", id: firstAlternativeId } },
      ]);
    }),
  );

  it.effect("rejects a quota or minimum that is not a positive whole number", () =>
    Effect.gen(function* () {
      const election = {
        seats: 2,
        candidates: candidates(firstAlternativeId, secondAlternativeId, thirdAlternativeId),
      };
      // A Droop quota without its floor: 11 / 3.
      const ballots = [
        ...times(6, [firstAlternativeId, secondAlternativeId]),
        ...times(3, [secondAlternativeId]),
        ...times(2, [thirdAlternativeId]),
      ];
      const reasons = yield* Effect.forEach(
        [
          { quota: (formal: number, seats: number) => formal / (seats + 1) },
          { quota: () => 0 },
          { quota: () => NaN },
          { minimumPreferences: 1.5 },
        ],
        (rules) =>
          Effect.flip(Vote.stv(election, ballots, rules)).pipe(
            Effect.map((error) => (error instanceof Vote.InvalidElection ? error.reason : error)),
          ),
        { concurrency: 1 },
      );
      expect(reasons).toEqual([
        { _tag: "InvalidQuota", quota: 11 / 3 },
        { _tag: "InvalidQuota", quota: 0 },
        { _tag: "InvalidQuota", quota: NaN },
        { _tag: "InvalidMinimumPreferences", minimumPreferences: 1.5 },
      ]);
    }),
  );

  it.effect("sends a tie at quota for too few vacancies to the tie rule", () =>
    Effect.gen(function* () {
      // At a quota of 2 all three get there: c on 3, and a and b level on 2.
      const count = Vote.stv(
        {
          seats: 2,
          candidates: candidates(firstAlternativeId, secondAlternativeId, thirdAlternativeId),
        },
        [
          ...times(2, [firstAlternativeId]),
          ...times(2, [secondAlternativeId]),
          ...times(3, [thirdAlternativeId]),
        ],
        { quota: () => 2 },
      );
      const refused = yield* count.pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
        Effect.flip,
      );
      expect(refused).toMatchObject({
        context: { _tag: "Quota", count: 1 },
        tied: [firstAlternativeId, secondAlternativeId],
      });
      const first = yield* count.pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.first));
      expect(first.elected).toEqual([thirdAlternativeId, firstAlternativeId]);
    }),
  );

  it.effect("leaves an election with no formal ballots to the tie rule, whatever the quota", () =>
    Effect.gen(function* () {
      const election = {
        seats: 1,
        candidates: candidates(firstAlternativeId, secondAlternativeId),
      };
      const refused = yield* Effect.forEach(
        [Vote.droopQuota, Vote.hareQuota],
        (quota) => Effect.flip(Vote.stv(election, [], { quota })),
        { concurrency: 1 },
      ).pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.refuse));
      expect(refused).toMatchObject([
        {
          context: { _tag: "Exclusion", count: 2 },
          tied: [firstAlternativeId, secondAlternativeId],
        },
        {
          context: { _tag: "Exclusion", count: 2 },
          tied: [firstAlternativeId, secondAlternativeId],
        },
      ]);
    }),
  );
});

describe("mechanism", () => {
  it.effect("resolves ballots as a sealed choice", () =>
    Effect.gen(function* () {
      const result = yield* Choice.resolve(
        Vote.mechanism({
          seats: 1,
          candidates: candidates(firstAlternativeId, secondAlternativeId),
        }),
        [[firstAlternativeId], [firstAlternativeId], [secondAlternativeId]],
      );
      expect(result.elected).toEqual([firstAlternativeId]);
      const approved = yield* Choice.resolve(
        Vote.mechanism(
          { seats: 1, candidates: candidates(firstAlternativeId, secondAlternativeId) },
          Vote.approval,
        ),
        [HashSet.make(firstAlternativeId, secondAlternativeId), HashSet.make(secondAlternativeId)],
      );
      expect(approved.elected).toEqual([secondAlternativeId]);
    }),
  );
});

describe("surplus methods", () => {
  // Quota 6. a's surplus of 6 goes to b at 1/2, taking b to 10 with 4
  // papers at 1 and 12 at 1/2; b's surplus of 4 then goes to c.
  const election = {
    seats: 3,
    candidates: candidates(
      firstAlternativeId,
      secondAlternativeId,
      thirdAlternativeId,
      fourthAlternativeId,
    ),
  };
  const ballots = [
    ...times(12, [firstAlternativeId, secondAlternativeId, thirdAlternativeId]),
    ...times(4, [secondAlternativeId, thirdAlternativeId]),
    ...times(3, [thirdAlternativeId]),
    ...times(2, [fourthAlternativeId]),
  ];
  const secondSurplus = (rules: Vote.Rules) =>
    Effect.map(Vote.stv(election, ballots, rules), (result) => result.counts[2]);

  it.effect("moves only the last bundle, at the surplus over its papers", () =>
    Effect.gen(function* () {
      const count = yield* secondSurplus({ surplus: "LastBundle" });
      // The 12 papers at 1/2, at 4/12 = 1/3: c gains 4.
      expect(count?.action).toMatchObject({
        transferValue: Option.some(Rational.makeUnsafe(1n, 3n)),
      });
      expect(count?.totals).toEqual({ a: 6, b: 6, c: 7, d: 2 });
    }),
  );

  it.effect("moves every paper at the surplus over all of them (inclusive)", () =>
    Effect.gen(function* () {
      const count = yield* secondSurplus({ surplus: "Inclusive" });
      // All 16 papers at 4/16 = 1/4: c gains 4.
      expect(count?.action).toMatchObject({
        transferValue: Option.some(Rational.makeUnsafe(1n, 4n)),
      });
      expect(count?.totals).toEqual({ a: 6, b: 6, c: 7, d: 2 });
    }),
  );

  it.effect("scales each parcel's own value by surplus over total (weighted inclusive)", () =>
    Effect.gen(function* () {
      const count = yield* secondSurplus({ surplus: "WeightedInclusive" });
      // 4/10 of each value: 4 papers at 2/5 give floor(1.6) = 1, 12 at 1/5
      // give floor(2.4) = 2. There is no single transfer value.
      expect(count?.action).toMatchObject({ transferValue: Option.none() });
      expect(count?.totals).toEqual({ a: 6, b: 6, c: 6, d: 2 });
      expect(count?.setAside).toBe(1);
    }),
  );

  it.effect("uses the quota it is given", () =>
    Effect.gen(function* () {
      const result = yield* Vote.stv(
        {
          seats: 2,
          candidates: candidates(firstAlternativeId, secondAlternativeId, thirdAlternativeId),
        },
        [
          ...times(6, [firstAlternativeId]),
          ...times(3, [secondAlternativeId]),
          ...times(2, [thirdAlternativeId]),
        ],
        { quota: Vote.hareQuota },
      );
      expect(result.quota).toBe(6);
      expect(result.elected).toEqual([firstAlternativeId, secondAlternativeId]);
    }),
  );
});

describe("single-winner and scoring methods", () => {
  const one = {
    seats: 1,
    candidates: candidates(
      firstAlternativeId,
      secondAlternativeId,
      thirdAlternativeId,
      fourthAlternativeId,
    ),
  };
  const ballots = [
    ...times(3, [firstAlternativeId, secondAlternativeId]),
    ...times(2, [secondAlternativeId, thirdAlternativeId]),
    ...times(2, [thirdAlternativeId, secondAlternativeId]),
    [fourthAlternativeId, thirdAlternativeId],
  ];

  it.effect("elects the most first preferences under first past the post", () =>
    Effect.gen(function* () {
      const result = yield* Vote.firstPastThePost(one, ballots);
      expect(result.elected).toEqual([firstAlternativeId]);
      expect(result.counts[0]?.totals).toEqual({ a: 3, b: 2, c: 2, d: 1 });
      const many = yield* Effect.flip(Vote.firstPastThePost({ ...one, seats: 2 }, ballots));
      expect(many).toMatchObject({ reason: { _tag: "NotSingleSeat", seats: 2 } });
      const handled = yield* Vote.firstPastThePost({ ...one, seats: 2 }, ballots).pipe(
        Effect.catchReason("InvalidElection", "NotSingleSeat", ({ seats }) =>
          Effect.succeed(seats),
        ),
      );
      expect(handled).toBe(2);
    }),
  );

  it.effect("transfers preferences under instant runoff", () =>
    Effect.gen(function* () {
      // d is excluded (c 3), then b (c 5): c beats a 5 to 3.
      const result = yield* Vote.instantRunoff()(one, ballots);
      expect(result.elected).toEqual([thirdAlternativeId]);
      expect(result.excluded).toEqual([fourthAlternativeId, secondAlternativeId]);
    }),
  );

  it.effect("scores rankings under the Borda count", () =>
    Effect.gen(function* () {
      const result = yield* Vote.borda(one, ballots);
      // 3, 2, 1 and 0 points for first to fourth.
      expect(result.counts[0]?.totals).toEqual({ a: 9, b: 16, c: 12, d: 3 });
      expect(result.elected).toEqual([secondAlternativeId]);
    }),
  );

  it.effect("counts approvals", () =>
    Effect.gen(function* () {
      const approvals = Array.map(ballots, (ballot) => HashSet.fromIterable(ballot));
      const result = yield* Vote.approval({ ...one, seats: 2 }, approvals);
      expect(result.counts[0]?.totals).toEqual({ a: 3, b: 7, c: 5, d: 1 });
      expect(result.elected).toEqual([secondAlternativeId, thirdAlternativeId]);
    }),
  );

  it.effect("ignores unknown candidates wherever an approval ballot lists them", () =>
    Effect.gen(function* () {
      // e and f are not standing.
      const result = yield* Vote.approval({ ...one, seats: 2 }, [
        HashSet.make(firstAlternativeId, fifthAlternativeId, secondAlternativeId),
        HashSet.make(fifthAlternativeId, sixthAlternativeId),
      ]);
      expect(result.counts[0]?.totals).toEqual({ a: 1, b: 1, c: 0, d: 0 });
      expect(result.formal).toBe(1);
      expect(result.informal).toBe(1);
    }),
  );

  it.effect("sends a tie for the last seat to the tie rule", () =>
    Effect.gen(function* () {
      // The single non-transferable vote: a, then b and c tie on 2.
      const refused = yield* Vote.plurality({ ...one, seats: 2 }, ballots).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.refuse),
        Effect.flip,
      );
      expect(refused._tag).toBe("TieUnresolved");
      const first = yield* Vote.plurality({ ...one, seats: 2 }, ballots).pipe(
        Effect.provideService(TieBreak.TieBreak, TieBreak.first),
      );
      expect(first.elected).toEqual([firstAlternativeId, secondAlternativeId]);
    }),
  );
});
