/**
 * Counts of weighted ballots: elections where a ballot can stand for any
 * amount of votes, such as a poll's weighted answers, a simulated electorate,
 * or many identical ballots added up.
 *
 * - {@link plurality}, {@link approval} and {@link borda} elect the candidates
 *   with the most votes or points.
 * - {@link twoRound} and {@link instantRunoff} fill one seat by a majority.
 * - {@link stv} is the single transferable vote with fractional transfers.
 *
 * `Vote` counts an election as the law does, in whole votes with every paper
 * accounted for. These counts are made for size and speed instead. Candidates
 * are positions, `0` to `candidates - 1`, votes are floating-point numbers,
 * and the result has the votes of each round and nothing more. Votes are
 * always added up in the order of the ballots, so the same ballots in the
 * same order give exactly the same numbers.
 *
 * Ties go to the active {@link TieBreak.TieBreak} rule, which is given the
 * candidates' positions, lowest first.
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
 * Votes for candidates in order of preference.
 *
 * @since 0.2.0
 */
export interface Ballot {
  /** How many votes the ballot stands for. */
  readonly weight: number;
  /** The positions of the candidates it ranks, most preferred first, each at most once. */
  readonly ranking: ReadonlyArray<number>;
}

/**
 * Votes for every candidate the voter approves of.
 *
 * @since 0.2.0
 */
export interface ApprovalBallot {
  /** How many votes the ballot stands for. */
  readonly weight: number;
  /** The positions of the candidates it approves of, each at most once. */
  readonly approved: ReadonlyArray<number>;
}

/**
 * The size of an election.
 *
 * @since 0.2.0
 */
export interface Election {
  /** The number of candidates. */
  readonly candidates: number;
  /** The number of seats to fill. */
  readonly seats: number;
}

/**
 * How a runoff decides who is lowest.
 *
 * @since 0.2.0
 */
export interface Exclusions {
  /**
   * When candidates tie for the fewest votes, the one who had fewer in the
   * round before goes, and failing that in the round before that, for up to
   * `lookBack` rounds. After that the {@link TieBreak.TieBreak} rule decides.
   * Defaults to every round there was.
   */
  readonly lookBack?: number;
}

/**
 * The rules of {@link stv}.
 *
 * @since 0.2.0
 */
export interface Rules extends Exclusions {
  /** The quota for a number of votes and seats: a finite number from 0 up. Defaults to {@link droopQuota}. */
  readonly quota?: (votes: number, seats: number) => number;
}

/**
 * The result of a count.
 *
 * @since 0.2.0
 */
export interface Result {
  /** The elected candidates, in order of election. */
  readonly elected: ReadonlyArray<number>;
  /**
   * Each candidate's votes or points in each round, by position. A candidate
   * out of the count has 0.
   */
  readonly rounds: ReadonlyArray<ReadonlyArray<number>>;
}

/**
 * The result of a single transferable vote.
 *
 * @since 0.2.0
 */
export interface StvResult extends Result {
  /** The votes that elect a candidate. */
  readonly quota: number;
}

/**
 * Why ballots cannot be counted.
 *
 * - `InvalidCandidates`: the number of candidates is not a positive whole
 *   number.
 * - `InvalidSeats`: the seats are not a positive whole number.
 * - `TooFewCandidates`: there are fewer candidates than seats.
 * - `InvalidWeight`: a ballot's weight is negative or not finite.
 * - `InvalidPreference`: a ballot names a candidate who isn't standing, or
 *   names one twice.
 * - `InvalidQuota`: {@link Rules.quota} returned something other than a finite
 *   number from 0 up.
 *
 * @since 0.2.0
 */
export const InvalidCountReason = Schema.Union([
  Schema.TaggedStruct("InvalidCandidates", {
    /** The number of candidates given. */
    candidates: Schema.Number,
  }),
  Schema.TaggedStruct("InvalidSeats", {
    /** The seats given. */
    seats: Schema.Number,
  }),
  Schema.TaggedStruct("TooFewCandidates", {
    /** The number of candidates. */
    candidates: Schema.Number,
    /** The number of seats. */
    seats: Schema.Number,
  }),
  Schema.TaggedStruct("InvalidWeight", {
    /** The ballot's position. */
    ballot: Schema.Int,
    /** The weight given. */
    weight: Schema.Number,
  }),
  Schema.TaggedStruct("InvalidPreference", {
    /** The ballot's position. */
    ballot: Schema.Int,
    /** The candidate it named. */
    candidate: Schema.Number,
  }),
  Schema.TaggedStruct("InvalidQuota", {
    /** The quota returned. */
    quota: Schema.Number,
  }),
]);

/**
 * Why ballots cannot be counted: the type of {@link InvalidCountReason}.
 *
 * @since 0.2.0
 */
export type InvalidCountReason = typeof InvalidCountReason.Type;

const describe = Match.typeTags<InvalidCountReason, string>()({
  InvalidCandidates: ({ candidates }) =>
    `candidates must be a positive whole number, not ${candidates}`,
  InvalidSeats: ({ seats }) => `seats must be a positive whole number, not ${seats}`,
  TooFewCandidates: ({ candidates, seats }) => `${candidates} candidates can't fill ${seats} seats`,
  InvalidWeight: ({ ballot, weight }) =>
    `the weight of ballot ${ballot} must be a finite number from 0 up, not ${weight}`,
  InvalidPreference: ({ ballot, candidate }) =>
    `ballot ${ballot} names candidate ${candidate}, who isn't standing or is already on it`,
  InvalidQuota: ({ quota }) => `the quota must be a finite number from 0 up, not ${quota}`,
});

/**
 * Ballots that cannot be counted, with a tagged {@link InvalidCountReason}
 * that `Effect.catchReason` can handle.
 *
 * @since 0.2.0
 */
export class InvalidCount extends Schema.TaggedError<
  InvalidCount,
  { readonly brand: unique symbol }
>()("InvalidCount", {
  /** Why the ballots cannot be counted. */
  reason: InvalidCountReason,
}) {
  /** The reason in words. */
  override get message(): string {
    return describe(this.reason);
  }
}

/**
 * A count: its result, or why there is none. Every count here fails with
 * {@link InvalidCount} when the ballots cannot be counted, and with
 * {@link TieBreak.TieUnresolved} when a tie reaches a tie rule that refuses it.
 *
 * @since 0.2.0
 */
export type Count<A = Result> = Effect.Effect<A, InvalidCount | TieBreak.TieUnresolved>;

/**
 * The Droop quota for votes that aren't whole: a billionth of the vote over
 * an exact `votes / (seats + 1)`, so that no more candidates can reach it than
 * there are seats.
 *
 * @since 0.2.0
 */
export const droopQuota = (votes: number, seats: number): number =>
  votes / (seats + 1) + votes * 1e-9;

/**
 * The Hare quota: `votes / seats`.
 *
 * @since 0.2.0
 */
export const hareQuota = (votes: number, seats: number): number => votes / seats;

const invalid = (reason: InvalidCountReason) => Effect.fail(new InvalidCount({ reason }));

const isPositiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0;

const isAmount = (value: number) => Number.isFinite(value) && value >= 0;

const at = (values: ReadonlyArray<number>, index: number) => values[index] ?? 0;

/** As `at`, for typed arrays: kept apart so that both stay fast to call for every ballot. */
const cell = (values: Float64Array | Int32Array, index: number) => values[index] ?? 0;

const sum = (values: ReadonlyArray<number>) =>
  Array.reduce(values, 0, (total, value) => total + value);

const positions = (count: number) => Array.makeBy(count, (index) => index);

const checkElection = ({ candidates, seats }: Election): Effect.Effect<void, InvalidCount> =>
  !isPositiveInteger(candidates)
    ? invalid({ _tag: "InvalidCandidates", candidates })
    : !isPositiveInteger(seats)
      ? invalid({ _tag: "InvalidSeats", seats })
      : candidates < seats
        ? invalid({ _tag: "TooFewCandidates", candidates, seats })
        : Effect.void;

/** The first thing wrong with the ballots, where `named` gives the candidates a ballot names. */
const findFault = <B extends { readonly weight: number }>(
  candidates: number,
  ballots: ReadonlyArray<B>,
  named: (ballot: B) => ReadonlyArray<number>,
): Option.Option<InvalidCountReason> => {
  // The last ballot to name each candidate, counting from 1.
  const namedBy = new Int32Array(candidates);
  for (let ballot = 0; ballot < ballots.length; ballot++) {
    const entry = ballots[ballot];
    if (entry === undefined || !isAmount(entry.weight)) {
      return Option.some({ _tag: "InvalidWeight", ballot, weight: entry?.weight ?? Number.NaN });
    }
    const choices = named(entry);
    for (let place = 0; place < choices.length; place++) {
      const candidate = at(choices, place);
      // Nobody has an entry but the candidates standing.
      const last = namedBy[candidate];
      if (last === undefined || last > ballot) {
        return Option.some({ _tag: "InvalidPreference", ballot, candidate });
      }
      namedBy[candidate] = ballot + 1;
    }
  }
  return Option.none();
};

const checkBallots = <B extends { readonly weight: number }>(
  candidates: number,
  ballots: ReadonlyArray<B>,
  named: (ballot: B) => ReadonlyArray<number>,
): Effect.Effect<void, InvalidCount> =>
  Option.match(findFault(candidates, ballots, named), {
    onNone: () => Effect.void,
    onSome: invalid,
  });

const ranking = (ballot: Ballot) => ballot.ranking;

/** Ballots on the move: each sits with its first preference still in the count. */
interface Piles {
  /** Adds up each candidate's votes. */
  readonly tally: () => Array<number>;
  /** Takes candidates out of the count, their ballots moving on at `factor` times their value. */
  readonly remove: (
    candidates: ReadonlyArray<number>,
    factor: (candidate: number) => number,
  ) => void;
}

const makePiles = (candidates: number, ballots: ReadonlyArray<Ballot>): Piles => {
  const count = ballots.length;
  const value = new Float64Array(count);
  // How far down its ranking each ballot is, and who it sits with: nobody, -1,
  // once its preferences run out.
  const place = new Int32Array(count);
  const holder = new Int32Array(count);
  for (let ballot = 0; ballot < count; ballot++) {
    const entry = ballots[ballot];
    value[ballot] = entry?.weight ?? 0;
    holder[ballot] = entry?.ranking[0] ?? -1;
  }
  const out = new Int32Array(candidates);
  return {
    // Re-adding every ballot in order, rather than adjusting the last tally,
    // keeps rounding errors from depending on how the ballots moved.
    tally: () => {
      const votes = new Float64Array(candidates);
      for (let ballot = 0; ballot < count; ballot++) {
        const candidate = cell(holder, ballot);
        if (candidate >= 0) {
          votes[candidate] = cell(votes, candidate) + cell(value, ballot);
        }
      }
      return Array.fromIterable(votes);
    },
    remove: (removed, factor) => {
      const factors = new Float64Array(candidates);
      for (const candidate of removed) {
        out[candidate] = 1;
        factors[candidate] = factor(candidate);
      }
      for (let ballot = 0; ballot < count; ballot++) {
        const from = cell(holder, ballot);
        if (from >= 0 && cell(out, from) === 1) {
          value[ballot] = cell(value, ballot) * cell(factors, from);
          const preferences = ballots[ballot]?.ranking ?? [];
          let next = cell(place, ballot) + 1;
          while (next < preferences.length && cell(out, at(preferences, next)) === 1) {
            next += 1;
          }
          place[ballot] = next;
          holder[ballot] = preferences[next] ?? -1;
        }
      }
    },
  };
};

const unchanged = () => 1;

/** The candidate to exclude: the lowest now, then in up to `lookBack` rounds before, then by the tie rule. */
const lowest = (
  continuing: ReadonlyArray<number>,
  rounds: ReadonlyArray<ReadonlyArray<number>>,
  { lookBack = Infinity }: Exclusions,
): Effect.Effect<ReadonlyArray<number>, TieBreak.TieUnresolved> => {
  let tied = continuing;
  const last = rounds.length - 1;
  for (let round = last; round >= 0 && last - round <= lookBack && tied.length > 1; round--) {
    const votes = rounds[round] ?? [];
    const fewest = Array.reduce(tied, Infinity, (low, candidate) =>
      Math.min(low, at(votes, candidate)),
    );
    tied = Array.filter(tied, (candidate) => at(votes, candidate) === fewest);
  }
  return TieBreak.draw(tied, { amount: 1, context: { _tag: "Exclusion", count: rounds.length } });
};

/** Elects the candidates of `among` with the most votes. */
const most = (
  votes: ReadonlyArray<number>,
  seats: number,
  method: string,
  among: ReadonlyArray<number> = positions(votes.length),
) =>
  TieBreak.highest(among, {
    amount: seats,
    score: (candidate) => at(votes, candidate),
    context: { _tag: "Seat", method },
  });

/** A count of one round, in which each ballot gives `points` to each of the first `places` candidates it names. */
const scoring = <B extends { readonly weight: number }>(
  name: string,
  named: (ballot: B) => ReadonlyArray<number>,
  points: (candidates: number, place: number) => number,
  places = Infinity,
) =>
  Effect.fn(`Tally.${name}`)(function* (election: Election, ballots: ReadonlyArray<B>) {
    const { candidates, seats } = election;
    yield* checkElection(election);
    yield* checkBallots(candidates, ballots, named);
    const votes = Array.makeBy(candidates, () => 0);
    for (const ballot of ballots) {
      const choices = named(ballot);
      const counted = Math.min(choices.length, places);
      for (let place = 0; place < counted; place++) {
        const candidate = at(choices, place);
        votes[candidate] = at(votes, candidate) + ballot.weight * points(candidates, place);
      }
    }
    const result: Result = { elected: yield* most(votes, seats, name), rounds: [votes] };

    return result;
  });

/**
 * Elects the candidates with the most first preferences: first past the post
 * for one seat, and the single non-transferable vote for more.
 *
 * @example
 * ```ts
 * import { Tally } from "@thomasfosterau/effect-choice";
 *
 * // Candidate 1 wins, 2.5 votes to 1.5.
 * const count = Tally.plurality({ candidates: 2, seats: 1 }, [
 *   { weight: 1.5, ranking: [0, 1] },
 *   { weight: 2.5, ranking: [1] },
 * ]);
 * ```
 *
 * @since 0.2.0
 */
export const plurality: (election: Election, ballots: ReadonlyArray<Ballot>) => Count = scoring(
  "plurality",
  ranking,
  () => 1,
  1,
);

/**
 * Elects the candidates with the most approvals.
 *
 * @since 0.2.0
 */
export const approval: (election: Election, ballots: ReadonlyArray<ApprovalBallot>) => Count =
  scoring(
    "approval",
    (ballot: ApprovalBallot) => ballot.approved,
    () => 1,
  );

/**
 * Elects the candidates with the most points: with `n` candidates, `n - 1`
 * for a first preference, `n - 2` for a second, and so on, and none for a
 * candidate the ballot leaves out.
 *
 * @since 0.2.0
 */
export const borda: (election: Election, ballots: ReadonlyArray<Ballot>) => Count = scoring(
  "borda",
  ranking,
  (candidates, place) => candidates - 1 - place,
);

/**
 * Fills one seat in up to two rounds. A candidate with more than half of the
 * first round's votes wins. Otherwise the top two go to a second round, where
 * each ballot goes to whichever of them it ranks higher.
 *
 * `second` is how people vote in the second round, for when some vote
 * tactically in the first. It defaults to the same ballots.
 *
 * @since 0.2.0
 */
export const twoRound: (
  candidates: number,
  first: ReadonlyArray<Ballot>,
  second?: ReadonlyArray<Ballot>,
) => Count = Effect.fn("Tally.twoRound")(function* (
  candidates: number,
  first: ReadonlyArray<Ballot>,
  second: ReadonlyArray<Ballot> = first,
) {
  yield* checkElection({ candidates, seats: 1 });
  yield* checkBallots(candidates, first, ranking);
  const opening = makePiles(candidates, first).tally();
  const half = sum(opening) / 2;
  const majority = Array.findFirstIndex(opening, (votes) => votes > half);
  if (candidates === 1 || Option.isSome(majority)) {
    return { elected: [Option.getOrElse(majority, () => 0)], rounds: [opening] };
  }
  const drawn = yield* most(opening, 2, "twoRound");
  const all = positions(candidates);
  const finalists = Array.filter(all, (candidate) => drawn.includes(candidate));
  if (second !== first) {
    yield* checkBallots(candidates, second, ranking);
  }

  const piles = makePiles(candidates, second);
  piles.remove(
    Array.filter(all, (candidate) => !drawn.includes(candidate)),
    unchanged,
  );
  const closing = piles.tally();
  return {
    elected: yield* most(closing, 1, "twoRound", finalists),
    rounds: [opening, closing],
  };
});

/**
 * Fills one seat by instant runoff. Until a candidate has more than half of
 * the votes still in the count, the lowest is excluded and their ballots move
 * to the next preference still in it.
 *
 * @since 0.2.0
 */
export const instantRunoff: (
  candidates: number,
  ballots: ReadonlyArray<Ballot>,
  rules?: Exclusions,
) => Count = Effect.fn("Tally.instantRunoff")(function* (
  candidates: number,
  ballots: ReadonlyArray<Ballot>,
  rules: Exclusions = {},
) {
  yield* checkElection({ candidates, seats: 1 });
  yield* checkBallots(candidates, ballots, ranking);
  const piles = makePiles(candidates, ballots);
  const rounds: Array<ReadonlyArray<number>> = [];
  let continuing: ReadonlyArray<number> = positions(candidates);
  while (true) {
    const votes = piles.tally();
    rounds.push(votes);
    const live = sum(votes);
    if (continuing.length === 1 || live === 0 || Array.some(votes, (count) => count > live / 2)) {
      return { elected: yield* most(votes, 1, "instantRunoff", continuing), rounds };
    }
    const excluded = yield* lowest(continuing, rounds, rules);
    continuing = Array.difference(continuing, excluded);
    piles.remove(excluded, unchanged);
  }
});

/**
 * Fills seats by the single transferable vote with fractional transfers, the
 * weighted inclusive Gregory method.
 *
 * In each round every candidate at the quota is elected, and all their
 * ballots move to the next preference still in the count, at their value
 * times the candidate's surplus over the candidate's votes. All of a round's
 * surpluses move together. If nobody is at the quota, the lowest candidate is
 * excluded and their ballots move at the value they have. When no more
 * candidates are left than seats, they are all elected.
 *
 * @since 0.2.0
 */
export const stv: (
  election: Election,
  ballots: ReadonlyArray<Ballot>,
  rules?: Rules,
) => Count<StvResult> = Effect.fn("Tally.stv")(function* (
  election: Election,
  ballots: ReadonlyArray<Ballot>,
  rules: Rules = {},
) {
  const { candidates, seats } = election;
  yield* checkElection(election);
  yield* checkBallots(candidates, ballots, ranking);
  const votesCast = Array.reduce(ballots, 0, (total, ballot) => total + ballot.weight);
  const quota = (rules.quota ?? droopQuota)(votesCast, seats);
  if (!isAmount(quota)) {
    return yield* invalid({ _tag: "InvalidQuota", quota });
  }
  const piles = makePiles(candidates, ballots);
  const rounds: Array<ReadonlyArray<number>> = [];
  const elected: Array<number> = [];
  let continuing: ReadonlyArray<number> = positions(candidates);
  while (elected.length < seats) {
    const votes = piles.tally();
    rounds.push(votes);
    const vacancies = seats - elected.length;
    const winners = yield* TieBreak.highest(
      continuing.length <= vacancies
        ? continuing
        : Array.filter(continuing, (candidate) => at(votes, candidate) >= quota),
      {
        amount: vacancies,
        score: (candidate) => at(votes, candidate),
        context: { _tag: "Quota", count: rounds.length },
      },
    );
    elected.push(...winners);
    const leaving = Array.isReadonlyArrayNonEmpty(winners)
      ? winners
      : yield* lowest(continuing, rounds, rules);
    continuing = Array.difference(continuing, leaving);
    piles.remove(leaving, (candidate) =>
      Array.isReadonlyArrayNonEmpty(winners)
        ? Math.max(0, at(votes, candidate) - quota) / (at(votes, candidate) || 1)
        : 1,
    );
  }

  return { elected, quota, rounds };
});
