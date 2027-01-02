/**
 * How a mechanism settles a tie its own rules cannot: two candidates with
 * equal votes at every count, two bids with equal claims on the last unit of
 * an allocation.
 *
 * Mechanisms read the {@link TieBreak} reference from the context, so a tie
 * rule is chosen where the mechanism is run rather than where it is defined.
 * The default is {@link lot}, a uniformly random choice from a
 * cryptographically secure source, which nobody can predict: electoral law
 * usually prescribes a drawing of lots. For a reproducible draw provide
 * {@link seededLot} and seed it with `Random.withSeed`, or provide
 * {@link first} or {@link refuse} instead.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as WebCrypto from "effect/crypto/WebCrypto";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";

/**
 * What a tie was about, tagged so that a rule or an error handler can branch
 * on it. Each member says what the tied values are; a `count` is the number of
 * the count that the tie holds up.
 *
 * - `Exclusion`: which candidate to exclude next (candidate identifiers).
 * - `SurplusOrder`: whose surplus to transfer first (candidate identifiers).
 * - `Quota`: which candidates to elect when more reach quota at the count than
 *   there are vacancies (candidate identifiers).
 * - `Seat`: which candidate a scoring method elects next (candidate
 *   identifiers).
 * - `ProRataRounding`: which bid gets a unit left over by rounding (the bids,
 *   each with its index).
 * - `Rationing`: which bid at the marginal price is filled next (the bids,
 *   each with its index).
 * - `DutchTakes`: whose take is filled next (pairs of bidder and quantity).
 * - `EnglishAllOut`: who buys when every bidder drops out at once (bidders).
 * - `Other`: a tie in a mechanism of your own.
 *
 * @since 0.1.0
 */
export const TieContext = Schema.Union([
  Schema.TaggedStruct("Exclusion", {
    /** The number of the count the tie holds up. */
    count: Schema.Int,
  }),
  Schema.TaggedStruct("SurplusOrder", {
    /** The number of the count the tie holds up. */
    count: Schema.Int,
  }),
  Schema.TaggedStruct("Quota", {
    /** The number of the count the tie holds up. */
    count: Schema.Int,
  }),
  Schema.TaggedStruct("Seat", {
    /** The scoring method, such as `"borda"`. */
    method: Schema.String,
  }),
  Schema.TaggedStruct("ProRataRounding", {
    /** The marginal price. */
    price: Schema.Finite,
  }),
  Schema.TaggedStruct("Rationing", {
    /** The marginal price. */
    price: Schema.Finite,
  }),
  Schema.TaggedStruct("DutchTakes", {
    /** The price on the clock. */
    price: Schema.Finite,
  }),
  Schema.TaggedStruct("EnglishAllOut", {
    /** The price at which everyone dropped out. */
    price: Schema.Finite,
  }),
  Schema.TaggedStruct("Other", {
    /** What the tie is about, in words. */
    description: Schema.String,
  }),
]);

/**
 * What a tie was about: the type of {@link TieContext}.
 *
 * @since 0.1.0
 */
export type TieContext = typeof TieContext.Type;

const describe = Match.typeTags<TieContext, string>()({
  Exclusion: ({ count }) => `exclusion at count ${count}`,
  SurplusOrder: ({ count }) => `largest surplus at count ${count}`,
  Quota: ({ count }) => `more candidates at quota than vacancies at count ${count}`,
  Seat: ({ method }) => `most points for a seat under ${method}`,
  ProRataRounding: ({ price }) => `rounding at the marginal price ${price}`,
  Rationing: ({ price }) => `rationing at the marginal price ${price}`,
  DutchTakes: ({ price }) => `takes at ${price}`,
  EnglishAllOut: ({ price }) => `all out at ${price}`,
  Other: ({ description }) => description,
});

/**
 * A tie the active {@link TieBreak} refused to settle.
 *
 * @since 0.1.0
 */
export class TieUnresolved extends Schema.TaggedError<
  TieUnresolved,
  { readonly brand: unique symbol }
>()("TieUnresolved", {
  /** What the tie was about. */
  context: TieContext,
  /** The tied values, in the order the mechanism found them. */
  tied: Schema.Array(Schema.Unknown),
}) {
  /** The tie in words, derived from the context. */
  override get message(): string {
    return `${this.tied.length} tied: ${describe(this.context)}`;
  }
}

/**
 * A tie rule: picks one of `tied`, which always holds at least two values in
 * the order the mechanism found them.
 *
 * @since 0.1.0
 */
export interface Rule {
  /** Picks one of the tied values; `context` says what the tie is about. */
  readonly choose: <A>(
    tied: Array.NonEmptyReadonlyArray<A>,
    context: TieContext,
  ) => Effect.Effect<A, TieUnresolved>;
  /**
   * Puts the tied values in the order they are to be taken: all of them, each
   * once, as repeated calls of `choose` would. Leave it out and {@link draw}
   * calls `choose` for each value it needs, which takes quadratic time over a
   * very large tie. A rule made by spreading another and replacing its
   * `choose` must replace or drop its `order` too.
   */
  readonly order?: <A>(
    tied: Array.NonEmptyReadonlyArray<A>,
    context: TieContext,
  ) => Effect.Effect<ReadonlyArray<A>, TieUnresolved>;
}

/** The `SecureRandom` service if one is provided, and otherwise one that draws from `WebCrypto`. */
const secureRandom = Effect.flatMap(
  Effect.serviceOption(SecureRandom.SecureRandom),
  Option.match({
    onNone: () =>
      Effect.map(WebCrypto.WebCrypto, (crypto) =>
        SecureRandom.make((size) => crypto.getRandomValues(new Uint8Array(size))),
      ),
    onSome: (service) => Effect.succeed(service),
  }),
);

/**
 * Draws lots: chooses uniformly at random from a cryptographically secure
 * source, Effect's `SecureRandom` service if one is provided and otherwise
 * the platform's `crypto.getRandomValues`. `Random.withSeed` has no effect on
 * it; use {@link seededLot} for a draw that can be repeated.
 *
 * @since 0.1.0
 */
export const lot: Rule = {
  choose: (tied) =>
    secureRandom.pipe(
      Effect.flatMap((random) => random.intBetween(0, tied.length, { halfOpen: true })),
      Effect.map((index) => tied[index] ?? tied[0]),
    ),
  order: (tied) => Effect.flatMap(secureRandom, (random) => random.shuffle(tied)),
};

/**
 * Draws lots with Effect's `Random` service, for tests and for counts that
 * must be repeatable: seed it with `Random.withSeed`. The service is not
 * cryptographically secure by default, so its draws can be predicted; where
 * that matters use {@link lot}.
 *
 * @since 0.1.0
 */
export const seededLot: Rule = {
  choose: (tied) => Random.choice(tied),
  order: (tied) => Random.shuffle(tied),
};

/**
 * Chooses the first tied value in the order the mechanism found them, which
 * each mechanism documents (usually the input order).
 *
 * @since 0.1.0
 */
export const first: Rule = {
  choose: (tied) => Effect.succeed(tied[0]),
  order: (tied) => Effect.succeed(tied),
};

/**
 * Refuses every tie, failing with {@link TieUnresolved}, which says what the
 * tie is about and what is tied, for when a tie should go to a human.
 *
 * @since 0.1.0
 */
export const refuse: Rule = {
  choose: (tied, context) => Effect.fail(new TieUnresolved({ context, tied })),
};

/**
 * The active tie rule, {@link lot} unless another is provided.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import { TieBreak } from "@thomasfosterau/effect-choice";
 *
 * declare const count: Effect.Effect<string>;
 * count.pipe(Effect.provideService(TieBreak.TieBreak, TieBreak.first));
 * ```
 *
 * @since 0.1.0
 */
export const TieBreak: Context.Reference<Rule> = Context.Reference<Rule>(
  "@thomasfosterau/effect-choice/TieBreak",
  { defaultValue: () => lot },
);

/**
 * Settles a tie with the active {@link TieBreak}, without asking it when there
 * is only one value.
 *
 * @since 0.1.0
 */
export const choose = <A>(
  tied: Array.NonEmptyReadonlyArray<A>,
  context: TieContext,
): Effect.Effect<A, TieUnresolved> =>
  tied.length === 1
    ? Effect.succeed(tied[0])
    : Effect.flatMap(TieBreak, (rule) => rule.choose(tied, context));

/**
 * Takes tied values, in the order the active {@link TieBreak} draws them,
 * until their sizes add up to `amount`; the last one taken may overshoot it.
 * The rule is not asked when every value fits, when there is only one, or when
 * `amount` is not positive.
 *
 * @example
 * ```ts
 * import { TieBreak } from "@thomasfosterau/effect-choice";
 *
 * // Two of three people, by lot.
 * const winners = TieBreak.draw(["ada", "bea", "cal"], {
 *   amount: 2,
 *   context: { _tag: "Other", description: "door prizes" },
 * });
 * ```
 *
 * @since 0.1.0
 */
export const draw = <A>(
  tied: ReadonlyArray<A>,
  options: {
    /** How much there is to go round. */
    readonly amount: number;
    /** What the tie is about. */
    readonly context: TieContext;
    /** How much of the amount a value takes up. Defaults to `1` each. */
    readonly size?: (value: A) => number;
  },
): Effect.Effect<ReadonlyArray<A>, TieUnresolved> => {
  const { amount, context, size = () => 1 } = options;
  if (amount <= 0 || !Array.isReadonlyArrayNonEmpty(tied)) {
    return Effect.succeed([]);
  }
  if (tied.length === 1 || Array.reduce(tied, 0, (sum, value) => sum + size(value)) <= amount) {
    return Effect.succeed(tied);
  }
  const untilFilled = (ordered: ReadonlyArray<A>) => {
    const [, left] = Array.mapAccum(ordered, amount, (before, value) => [
      before - size(value),
      before,
    ]);
    return Array.map(
      Array.takeWhile(Array.zip(ordered, left), ([, before]) => before > 0),
      ([value]) => value,
    );
  };
  const oneByOne = (
    pool: ReadonlyArray<A>,
    left: number,
    drawn: ReadonlyArray<A>,
  ): Effect.Effect<ReadonlyArray<A>, TieUnresolved> =>
    left <= 0 || !Array.isReadonlyArrayNonEmpty(pool)
      ? Effect.succeed(drawn)
      : Effect.flatMap(choose(pool, context), (chosen) =>
          oneByOne(
            Array.remove(pool, pool.indexOf(chosen)),
            left - size(chosen),
            Array.append(drawn, chosen),
          ),
        );
  return Effect.flatMap(TieBreak, (rule) =>
    rule.order === undefined
      ? oneByOne(tied, amount, [])
      : Effect.map(rule.order(tied, context), untilFilled),
  );
};

/**
 * Takes the `amount` values with the highest scores, highest first. Values
 * with the same score keep the order they came in, and the active
 * {@link TieBreak} is asked only when they tie for the last places.
 *
 * @example
 * ```ts
 * import { TieBreak } from "@thomasfosterau/effect-choice";
 *
 * // The tie rule picks Bea or Cal to join Ada.
 * const winners = TieBreak.highest(["ada", "bea", "cal"], {
 *   amount: 2,
 *   score: (name) => (name === "ada" ? 9 : 7),
 *   context: { _tag: "Seat", method: "a show of hands" },
 * });
 * ```
 *
 * @since 0.2.0
 */
export const highest = <A>(
  values: ReadonlyArray<A>,
  options: {
    /** How many values to take. */
    readonly amount: number;
    /** A value's score. */
    readonly score: (value: A) => number;
    /** What a tie for the last places is about. */
    readonly context: TieContext;
  },
): Effect.Effect<ReadonlyArray<A>, TieUnresolved> => {
  const { amount, context, score } = options;
  const valueOf = (entry: { readonly value: A }) => entry.value;
  const descending = Array.sort(
    Array.map(values, (value) => ({ value, score: score(value) })),
    Order.flip(Order.mapInput(Order.Number, (entry: { readonly score: number }) => entry.score)),
  );
  return Option.match(Array.get(descending, Math.min(amount, descending.length) - 1), {
    onNone: () => Effect.succeed([]),
    onSome: (last) => {
      const above = Array.takeWhile(descending, (entry) => entry.score > last.score);
      const level = Array.filter(descending, (entry) => entry.score === last.score);
      return Effect.map(
        draw(Array.map(level, valueOf), { amount: amount - above.length, context }),
        (drawn) => [...Array.map(above, valueOf), ...drawn],
      );
    },
  });
};
