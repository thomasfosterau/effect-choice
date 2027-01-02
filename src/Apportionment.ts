/**
 * Apportionment: sharing seats among parties in proportion to their votes.
 *
 * - A {@link Method} shares a number of seats: {@link dHondt},
 *   {@link sainteLague}, {@link modifiedSainteLague}, {@link hare} and
 *   {@link droop}, or one of your own made with {@link highestAverages} or
 *   {@link largestRemainders}.
 * - {@link mixedMember} adds list seats to seats already won in districts:
 *   in parallel, or making up for what the districts left out, with a
 *   party's overhang kept or levelled out.
 *
 * Parties are positions in an array: party `0` is the one whose votes come
 * first, and the seats come back in the same order. Votes may be any finite
 * numbers from 0 up, whole or not, so the weighted votes of a sample need no
 * rounding. They are compared as floating-point numbers: the same votes
 * always give the same seats, but two shares that are equal on paper may
 * differ in the last bit.
 *
 * A party without votes never gets a seat by its share. When parties tie for
 * a seat, the active {@link TieBreak.TieBreak} rule decides; it is given the
 * parties' positions, lowest first.
 *
 * @since 0.2.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TieBreak from "./TieBreak.ts";

/**
 * Why seats cannot be shared.
 *
 * - `InvalidSeats`: a number of seats is not a whole number from 0 up.
 * - `InvalidVotes`: a party's votes are negative or not finite.
 * - `MismatchedParties`: the lists of a {@link MixedElection} are not all one
 *   entry per party.
 * - `InvalidMethod`: a method's divisor or quota is not a positive finite
 *   number, or its quota gives out so many seats too few or too many that
 *   one per party doesn't make up for it.
 *
 * @since 0.2.0
 */
export const InvalidApportionmentReason = Schema.Union([
  Schema.TaggedStruct("InvalidSeats", {
    /** The seats given. */
    seats: Schema.Number,
  }),
  Schema.TaggedStruct("InvalidVotes", {
    /** The party's position. */
    party: Schema.Int,
    /** The votes given. */
    votes: Schema.Number,
  }),
  Schema.TaggedStruct("MismatchedParties", {
    /** How many entries the districts, votes and eligibility have. */
    lengths: Schema.Array(Schema.Int),
  }),
  Schema.TaggedStruct("InvalidMethod", {
    /** The method's name. */
    method: Schema.String,
    /** The divisor or quota. */
    value: Schema.Number,
  }),
]);

/**
 * Why seats cannot be shared: the type of {@link InvalidApportionmentReason}.
 *
 * @since 0.2.0
 */
export type InvalidApportionmentReason = typeof InvalidApportionmentReason.Type;

const describe = Match.typeTags<InvalidApportionmentReason, string>()({
  InvalidSeats: ({ seats }) => `seats must be a whole number from 0 up, not ${seats}`,
  InvalidVotes: ({ party, votes }) =>
    `the votes of party ${party} must be a finite number from 0 up, not ${votes}`,
  MismatchedParties: ({ lengths }) =>
    `districts, votes and eligible must have one entry per party, not ${lengths.join(", ")}`,
  InvalidMethod: ({ method, value }) => `${method} can't share the seats out by ${value}`,
});

/**
 * Seats that cannot be shared, with a tagged
 * {@link InvalidApportionmentReason} that `Effect.catchReason` can handle.
 *
 * @since 0.2.0
 */
export class InvalidApportionment extends Schema.TaggedError<
  InvalidApportionment,
  { readonly brand: unique symbol }
>()("InvalidApportionment", {
  /** Why the seats cannot be shared. */
  reason: InvalidApportionmentReason,
}) {
  /** The reason in words. */
  override get message(): string {
    return describe(this.reason);
  }
}

/**
 * Each party's seats, in the order of its votes, or why there are none.
 *
 * @since 0.2.0
 */
export type Shares = Effect.Effect<
  ReadonlyArray<number>,
  InvalidApportionment | TieBreak.TieUnresolved
>;

/**
 * Shares `seats` among parties in proportion to `votes`. With no votes at
 * all, nobody gets any.
 *
 * @since 0.2.0
 */
export type Method = (votes: ReadonlyArray<number>, seats: number) => Shares;

const invalid = (reason: InvalidApportionmentReason) =>
  Effect.fail(new InvalidApportionment({ reason }));

const isSeats = (value: number) => Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: number) => Number.isFinite(value) && value > 0;

const sum = (values: ReadonlyArray<number>) =>
  Array.reduce(values, 0, (total, value) => total + value);

const at = (values: ReadonlyArray<number>, party: number) => values[party] ?? 0;

/** A method that shares at least one seat among the parties with votes, once the input is known to be good. */
const method =
  (
    share: (votes: ReadonlyArray<number>, seats: number, voting: ReadonlyArray<number>) => Shares,
  ): Method =>
  (votes, seats) =>
    Effect.suspend(() => {
      if (!isSeats(seats)) {
        return invalid({ _tag: "InvalidSeats", seats });
      }
      const bad = Array.findFirstIndex(votes, (count) => !Number.isFinite(count) || count < 0);
      if (Option.isSome(bad)) {
        return invalid({ _tag: "InvalidVotes", party: bad.value, votes: at(votes, bad.value) });
      }
      const voting = Array.flatMap(votes, (count, party) => (count > 0 ? [party] : []));
      return seats === 0 || !Array.isReadonlyArrayNonEmpty(voting)
        ? Effect.succeed(Array.map(votes, () => 0))
        : share(votes, seats, voting);
    });

/**
 * A highest-averages method: seats go one at a time to the party with the
 * most votes per divisor. `divisor` gives what a party's votes are divided by
 * when it already holds `held` seats, which should rise with `held`, and `name` describes the method in ties
 * and errors.
 *
 * @example
 * ```ts
 * import { Apportionment } from "@thomasfosterau/effect-choice";
 *
 * // The Imperiali method, which favours large parties.
 * const imperiali = Apportionment.highestAverages("Imperiali", (held) => held + 2);
 * ```
 *
 * @since 0.2.0
 */
export const highestAverages = (name: string, divisor: (held: number) => number): Method =>
  method((votes, seats, voting) =>
    Effect.gen(function* () {
      const divisors = Array.makeBy(seats, divisor);
      const wrong = Array.findFirst(divisors, (value) => !isPositive(value));
      if (Option.isSome(wrong)) {
        return yield* invalid({ _tag: "InvalidMethod", method: name, value: wrong.value });
      }
      const held = Array.map(votes, () => 0);
      const quotients = Array.map(votes, (count) => count / at(divisors, 0));
      let left = seats;
      while (left > 0) {
        const best = Array.reduce(voting, 0, (high, party) => Math.max(high, at(quotients, party)));
        const winners = yield* TieBreak.draw(
          Array.filter(voting, (party) => at(quotients, party) === best),
          { amount: left, context: { _tag: "Seat", method: name } },
        );
        for (const party of winners) {
          held[party] = at(held, party) + 1;
          // Nobody is asked about the divisor after the last seat.
          quotients[party] = at(votes, party) / at(divisors, Math.min(at(held, party), seats - 1));
        }
        left -= winners.length;
      }

      return held;
    }),
  );

/**
 * A largest-remainder method: each party gets a seat for every full quota of
 * votes, and the seats left over go one each to the largest remainders. If
 * the quota is so low that the parties get too many seats, those with the
 * smallest remainders give them back. `quota` gives the votes a seat costs,
 * and `name` describes the method in ties and errors.
 *
 * @since 0.2.0
 */
export const largestRemainders = (
  name: string,
  quota: (votes: number, seats: number) => number,
): Method =>
  method((votes, seats, voting) =>
    Effect.gen(function* () {
      const price = quota(sum(votes), seats);
      const held = Array.map(votes, (count) => Math.floor(count / price));
      const remainder = (party: number) => at(votes, party) / price - at(held, party);
      const left = seats - sum(held);
      if (!isPositive(price) || Math.abs(left) > voting.length) {
        return yield* invalid({ _tag: "InvalidMethod", method: name, value: price });
      }
      const context: TieBreak.TieContext = { _tag: "Seat", method: name };
      const winners = yield* TieBreak.highest(voting, { amount: left, score: remainder, context });
      for (const party of winners) {
        held[party] = at(held, party) + 1;
      }
      while (sum(held) > seats) {
        const [loser = 0] = yield* TieBreak.highest(
          Array.filter(voting, (party) => at(held, party) > 0),
          { amount: 1, score: (party) => -remainder(party), context },
        );
        held[loser] = at(held, loser) - 1;
      }

      return held;
    }),
  );

/**
 * The D'Hondt (Jefferson) method: divisors 1, 2, 3 and so on.
 *
 * @example
 * ```ts
 * import { Apportionment } from "@thomasfosterau/effect-choice";
 *
 * // 4, 3, 1 and 0 seats.
 * const seats = Apportionment.dHondt([100_000, 80_000, 30_000, 20_000], 8);
 * ```
 *
 * @since 0.2.0
 */
export const dHondt: Method = highestAverages("D'Hondt", (held) => held + 1);

/**
 * The Sainte-Laguë (Webster) method: divisors 1, 3, 5 and so on.
 *
 * @since 0.2.0
 */
export const sainteLague: Method = highestAverages("Sainte-Laguë", (held) => 2 * held + 1);

/**
 * The modified Sainte-Laguë method: as {@link sainteLague}, but with a first
 * divisor of 1.4, which makes a party's first seat harder to win.
 *
 * @since 0.2.0
 */
export const modifiedSainteLague: Method = highestAverages("modified Sainte-Laguë", (held) =>
  held === 0 ? 1.4 : 2 * held + 1,
);

/**
 * Largest remainders with the Hare quota (the Hamilton method): votes over
 * seats.
 *
 * @since 0.2.0
 */
export const hare: Method = largestRemainders("Hare", (votes, seats) => votes / seats);

/**
 * Largest remainders with the exact Droop quota: votes over one more than the
 * seats, not rounded.
 *
 * @since 0.2.0
 */
export const droop: Method = largestRemainders("Droop", (votes, seats) => votes / (seats + 1));

/**
 * How the two tiers of a mixed-member election meet.
 *
 * - `Parallel`: the list seats are shared on list votes alone, whatever
 *   happened in the districts.
 * - `KeepOverhang`: a party's seats, districts and lists together, are its
 *   share of the whole house, but never fewer than the districts it won. The
 *   extra seats make the house larger.
 * - `LevelOverhang`: as `KeepOverhang`, but first the house grows a seat at a
 *   time until every party's share covers its districts, or until it reaches
 *   {@link MixedElection.largestHouse}.
 *
 * @since 0.2.0
 */
export type Tiers = "Parallel" | "KeepOverhang" | "LevelOverhang";

/**
 * A mixed-member election whose districts are decided. `districts`, `votes`
 * and `eligible` have one entry per party.
 *
 * @since 0.2.0
 */
export interface MixedElection {
  /** The seats each party won in districts. */
  readonly districts: ReadonlyArray<number>;
  /** Each party's list votes. */
  readonly votes: ReadonlyArray<number>;
  /** Whether each party takes part in the list tier: whether it passed the threshold, say. */
  readonly eligible: ReadonlyArray<boolean>;
  /** The number of list seats. */
  readonly listSeats: number;
  /** How seats are shared. */
  readonly method: Method;
  /** How the tiers meet. */
  readonly tiers: Tiers;
  /**
   * The house `LevelOverhang` stops growing at, as a multiple of its first
   * size: a party with many districts and few votes could otherwise need
   * thousands of seats. Defaults to `3`.
   */
  readonly largestHouse?: number;
}

/**
 * The seats of a mixed-member election.
 *
 * @since 0.2.0
 */
export interface MixedResult {
  /** Each party's seats, districts and lists together. */
  readonly seats: ReadonlyArray<number>;
  /** Each party's list seats. */
  readonly list: ReadonlyArray<number>;
  /** The number of seats in the house. */
  readonly house: number;
  /** How many of them are overhang: seats over the size the house was shared out at. */
  readonly overhang: number;
}

/**
 * Shares out the list seats of a mixed-member election.
 *
 * In the two compensating {@link Tiers}, districts won by a party outside the
 * list tier come off the top of the house before the rest is shared. Under
 * `LevelOverhang` a party without list votes counts as outside too, because
 * no house is large enough to level it.
 *
 * Fails with {@link InvalidApportionment} when the seats cannot be shared,
 * and with {@link TieBreak.TieUnresolved} when a tie reaches a tie rule that
 * refuses it.
 *
 * @since 0.2.0
 */
export const mixedMember = (
  election: MixedElection,
): Effect.Effect<MixedResult, InvalidApportionment | TieBreak.TieUnresolved> =>
  Effect.gen(function* () {
    const { districts, listSeats, largestHouse = 3, method: share, tiers } = election;
    const lengths = [districts.length, election.votes.length, election.eligible.length];
    if (Array.dedupe(lengths).length > 1) {
      return yield* invalid({ _tag: "MismatchedParties", lengths });
    }
    const wrong = Array.findFirst([listSeats, ...districts], (seats) => !isSeats(seats));
    if (Option.isSome(wrong)) {
      return yield* invalid({ _tag: "InvalidSeats", seats: wrong.value });
    }
    const levels = tiers === "LevelOverhang";
    const inside = Array.map(
      election.eligible,
      (eligible, party) => eligible && !(levels && at(election.votes, party) === 0),
    );
    const votes = Array.map(election.votes, (count, party) => (inside[party] === true ? count : 0));
    if (tiers === "Parallel") {
      const list = yield* share(votes, listSeats);
      const seats = Array.map(districts, (won, party) => won + at(list, party));
      return { seats, list, house: sum(seats), overhang: 0 };
    }
    const outside = sum(Array.filter(districts, (_, party) => inside[party] !== true));
    const size = sum(districts) + listSeats;
    const largest = levels ? size * largestHouse : size;
    let house = size;
    let shares = yield* share(votes, house - outside);
    const falls = (won: number, party: number) => inside[party] === true && at(shares, party) < won;
    while (house < largest && Array.some(districts, falls)) {
      house += 1;
      shares = yield* share(votes, house - outside);
    }

    const seats = Array.map(districts, (won, party) =>
      inside[party] === true ? Math.max(won, at(shares, party)) : won,
    );
    const total = sum(seats);
    return {
      seats,
      list: Array.map(seats, (count, party) => count - at(districts, party)),
      house: total,
      overhang: Math.max(0, total - house),
    };
  }).pipe(Effect.withSpan("Apportionment.mixedMember"));
