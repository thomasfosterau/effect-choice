/**
 * Drafts, as a sequential {@link Choice.Protocol}: teams (actors) take turns
 * choosing players (alternatives) with the picks they hold.
 *
 * A draft is a list of picks in order. Build it with {@link linear} or
 * {@link snake}, then reshape it with {@link insert} (priority or
 * compensation picks) and {@link trade} (picks changing hands). Each pick
 * remembers the round it belongs to and the team it was first allotted to.
 *
 * A team may hold a **claim** on a player (a territorial, academy or legacy
 * pick, say). When another team selects a claimed player, that is a bid, and
 * the claiming team is asked whether to match it. A match gives the claiming
 * team the player at the bid's pick; the bidding team's pick and every later
 * one move back a place, and the bidding team chooses again. What a match
 * costs is the draft's {@link Matching} rule: free ({@link matchFree}), the
 * claiming team's next pick ({@link matchByForfeit}), or a points bill paid
 * with later picks ({@link matchWithPoints}).
 *
 * A team may pass, forfeiting its remaining picks.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Choice from "./Choice.ts";

// --- Picks -------------------------------------------------------------------

/**
 * A pick, which keeps its identity as it moves through the order. `Kind` is
 * the kinds of pick the draft has; name them to have a misspelt one rejected.
 *
 * @since 0.1.0
 */
export interface Pick<out Kind extends string = string> {
  /** The round the pick belongs to. */
  readonly round: number;
  /** The team the pick was first allotted to. */
  readonly originalTeam: Choice.ActorId;
  /** The team that holds the pick. */
  readonly team: Choice.ActorId;
  /** What kind of pick it is, such as `"Regular"` or `"Priority"`. */
  readonly kind: Kind;
}

/** The rounds from 1 to `rounds`, rounded down, and at least one. */
const roundsTo = (rounds: number) => Array.range(1, Math.max(1, Math.floor(rounds)));

/**
 * The same `order` of teams in every one of `rounds` rounds. `rounds` is
 * rounded down, and there is always at least one.
 *
 * @since 0.1.0
 */
export const linear = (
  order: ReadonlyArray<Choice.ActorId>,
  rounds: number,
): ReadonlyArray<Pick<"Regular">> =>
  Array.flatMap(roundsTo(rounds), (round) =>
    Array.map(order, (team): Pick<"Regular"> => ({
      round,
      originalTeam: team,
      team,
      kind: "Regular",
    })),
  );

/**
 * `order` in odd rounds and its reverse in even rounds, for `rounds` rounds.
 * `rounds` is rounded down, and there is always at least one.
 *
 * @since 0.1.0
 */
export const snake = (
  order: ReadonlyArray<Choice.ActorId>,
  rounds: number,
): ReadonlyArray<Pick<"Regular">> =>
  Array.flatMap(roundsTo(rounds), (round) =>
    Array.map(round % 2 === 1 ? order : Array.reverse(order), (team): Pick<"Regular"> => ({
      round,
      originalTeam: team,
      team,
      kind: "Regular",
    })),
  );

/**
 * `picks` with `inserted` placed before the pick at `index` (from 0); an
 * index past the end appends them.
 *
 * @since 0.1.0
 */
export const insert = <Kind extends string, Inserted extends string>(
  picks: ReadonlyArray<Pick<Kind>>,
  index: number,
  inserted: ReadonlyArray<Pick<Inserted>>,
): ReadonlyArray<Pick<Kind | Inserted>> => [
  ...Array.take(picks, index),
  ...inserted,
  ...Array.drop(picks, index),
];

/** An `ActorId` in an error. */
const actorId = Schema.String.pipe(
  Schema.fromBrand("@thomasfosterau/effect-choice/ActorId", Choice.ActorId),
);

/** An `AlternativeId` in an error. */
const alternativeId = Schema.String.pipe(
  Schema.fromBrand("@thomasfosterau/effect-choice/AlternativeId", Choice.AlternativeId),
);

/**
 * Why a draft cannot be run.
 *
 * - `NoSuchPick`: no pick matches the one to trade to `team`.
 * - `UnknownPlayer`: a claimed player is not in the pool.
 * - `DuplicateClaim`: a player is claimed twice.
 *
 * @since 0.1.0
 */
export const InvalidDraftReason = Schema.Union([
  Schema.TaggedStruct("NoSuchPick", {
    /** The team the pick was to go to. */
    team: actorId,
  }),
  Schema.TaggedStruct("UnknownPlayer", {
    /** The claimed player. */
    player: alternativeId,
  }),
  Schema.TaggedStruct("DuplicateClaim", {
    /** The player claimed twice. */
    player: alternativeId,
  }),
]);

/**
 * Why a draft cannot be run: the type of
 * {@link InvalidDraftReason}.
 *
 * @since 0.1.0
 */
export type InvalidDraftReason = typeof InvalidDraftReason.Type;

const describeInvalidDraft = Match.typeTags<InvalidDraftReason, string>()({
  NoSuchPick: ({ team }) => `no such pick to trade to ${team}`,
  UnknownPlayer: ({ player }) => `claimed player ${player} is not in the pool`,
  DuplicateClaim: ({ player }) => `player ${player} is claimed twice`,
});

/**
 * A draft that cannot be run, with a tagged
 * {@link InvalidDraftReason} that `Effect.catchReason` can handle.
 *
 * @since 0.1.0
 */
export class InvalidDraft extends Schema.TaggedError<
  InvalidDraft,
  { readonly brand: unique symbol }
>()("InvalidDraft", {
  /** Why the draft cannot be run. */
  reason: InvalidDraftReason,
}) {
  /** The reason in words. */
  override get message(): string {
    return describeInvalidDraft(this.reason);
  }
}

/**
 * `picks` with the first pick matching `which` handed to `team`. Fails with
 * {@link InvalidDraft} when no pick matches.
 *
 * @since 0.1.0
 */
export const trade = <Kind extends string>(
  picks: ReadonlyArray<Pick<Kind>>,
  which: (pick: Pick<Kind>) => boolean,
  team: Choice.ActorId,
): Effect.Effect<ReadonlyArray<Pick<Kind>>, InvalidDraft> =>
  Option.match(Array.findFirstIndex(picks, which), {
    onNone: () => Effect.fail(new InvalidDraft({ reason: { _tag: "NoSuchPick", team } })),
    onSome: (index) =>
      Effect.succeed(
        Array.map(picks, (pick, innerIndex): Pick<Kind> =>
          innerIndex === index ? { ...pick, team } : pick,
        ),
      ),
  });

// --- Claims and matching -----------------------------------------------------

/**
 * A team's claim on a player, which lets it match other teams' bids for them.
 * `Kind` is the kinds of claim the draft has, as for a {@link Pick}.
 *
 * @since 0.1.0
 */
export interface Claim<out Kind extends string = string> {
  /** The claimed player. */
  readonly player: Choice.AlternativeId;
  /** The claiming team. */
  readonly team: Choice.ActorId;
  /** The kind of claim, such as `"Academy"`. */
  readonly kind: Kind;
}

/**
 * A pick still to be used, with its overall number.
 *
 * @since 0.1.0
 */
export interface NumberedPick {
  /** The pick. */
  readonly pick: Pick;
  /** Its overall pick number. */
  readonly number: number;
}

/**
 * A pick that slid back in the order after paying part of a matched bid.
 *
 * @since 0.1.0
 */
export interface Slide {
  /** The pick's overall number before it slid. */
  readonly from: number;
  /** The pick's overall number after it slid. */
  readonly to: number;
}

/**
 * What a team paid to match a bid.
 *
 * @since 0.1.0
 */
export interface Payment {
  /** The matching team. */
  readonly team: Choice.ActorId;
  /** The player the team matched a bid for. */
  readonly player: Choice.AlternativeId;
  /** What was owed, in the matching rule's units. */
  readonly cost: number;
  /** The overall numbers (at the time) of the picks surrendered. */
  readonly surrendered: ReadonlyArray<number>;
  /** The pick that finished the payment, if one slid back. */
  readonly slid: Option.Option<Slide>;
  /** What was still owed once the team's picks ran out. */
  readonly deficit: number;
}

/**
 * What a matching rule decided: the picks left, and what was paid.
 *
 * @since 0.1.0
 */
export interface Settlement {
  /** The picks still to be used, in order, after payment. */
  readonly picks: ReadonlyArray<Pick>;
  /** The overall numbers of the picks surrendered. */
  readonly surrendered: ReadonlyArray<number>;
  /** The pick that slid back, if one did. */
  readonly slid: Option.Option<Slide>;
  /** What was still owed once the team's picks ran out. */
  readonly deficit: number;
}

/**
 * What matching a bid costs, and how it is paid.
 *
 * @since 0.1.0
 */
export interface Matching {
  /** What matching a bid made with the pick numbered `number` costs. */
  readonly cost: (number: number) => number;
  /** What the team can pay with `picks`: the value of its picks after the one on the clock. */
  readonly budget: (picks: ReadonlyArray<NumberedPick>, team: Choice.ActorId) => number;
  /**
   * Pays `cost` for `team` from `picks`, the picks after the one on the clock,
   * numbered from the next selection.
   */
  readonly pay: (
    picks: ReadonlyArray<NumberedPick>,
    team: Choice.ActorId,
    cost: number,
  ) => Settlement;
}

const unchanged = (picks: ReadonlyArray<NumberedPick>): ReadonlyArray<Pick> =>
  Array.map(picks, (entry) => entry.pick);

/**
 * Matching costs nothing.
 *
 * @since 0.1.0
 */
export const matchFree: Matching = {
  cost: () => 0,
  budget: () => 0,
  pay: (picks) => ({ picks: unchanged(picks), surrendered: [], slid: Option.none(), deficit: 0 }),
};

/**
 * Matching costs the matching team its next pick; with none left, a deficit
 * of one pick.
 *
 * @since 0.1.0
 */
export const matchByForfeit: Matching = {
  cost: () => 1,
  budget: (picks, team) => Array.filter(picks, (entry) => entry.pick.team === team).length,
  pay: (picks, team) =>
    Option.match(
      Array.findFirst(picks, (entry) => entry.pick.team === team),
      {
        onNone: () => ({
          picks: unchanged(picks),
          surrendered: [],
          slid: Option.none(),
          deficit: 1,
        }),
        onSome: (next) => ({
          picks: unchanged(Array.filter(picks, (entry) => entry !== next)),
          surrendered: [next.number],
          slid: Option.none(),
          deficit: 0,
        }),
      },
    ),
};

/**
 * Matching costs `points(number)` of the bid's pick, less `discount` (a share
 * from 0 to 1), rounded to the nearest point, and is paid with the matching
 * team's later picks in order: each pick worth no more than what is still
 * owed is surrendered; the pick that finishes the payment slides back to the
 * first place, no earlier than it was, worth no more than its remaining
 * points; anything still owed once the team's picks run out is a deficit.
 *
 * @since 0.1.0
 */
export const matchWithPoints = (options: {
  /** The points value of each overall pick number. */
  readonly points: (number: number) => number;
  /** The share of a bid's value the matching team is excused. Defaults to `0`. */
  readonly discount?: number;
}): Matching => {
  const { points } = options;
  const discount = options.discount ?? 0;
  return {
    cost: (number) => Math.round(points(number) * (1 - discount)),
    budget: (picks, team) =>
      Array.reduce(picks, 0, (sum, entry) =>
        entry.pick.team === team ? sum + points(entry.number) : sum,
      ),
    pay: (picks, team, cost) => {
      interface Paying {
        readonly owed: number;
        readonly surrendered: ReadonlyArray<NumberedPick>;
        readonly slide: Option.Option<{ readonly entry: NumberedPick; readonly left: number }>;
      }
      const start: Paying = { owed: cost, surrendered: [], slide: Option.none() };
      const paid = Array.reduce(
        Array.filter(picks, (entry) => entry.pick.team === team),
        start,
        (acc, entry): Paying => {
          const value = points(entry.number);
          return acc.owed <= 0
            ? acc
            : value <= acc.owed
              ? {
                  ...acc,
                  owed: acc.owed - value,
                  surrendered: Array.append(acc.surrendered, entry),
                }
              : { ...acc, owed: 0, slide: Option.some({ entry, left: value - acc.owed }) };
        },
      );
      const base = Option.match(Array.head(picks), {
        onNone: () => 0,
        onSome: (first) => first.number,
      });
      const kept = Array.filter(
        picks,
        (entry) =>
          !Array.contains(paid.surrendered, entry) &&
          !Option.exists(paid.slide, (state) => state.entry === entry),
      );
      return Option.match(paid.slide, {
        onNone: () => ({
          picks: unchanged(kept),
          surrendered: Array.map(paid.surrendered, (numberedPick) => numberedPick.number),
          slid: Option.none(),
          deficit: paid.owed,
        }),
        onSome: ({ entry, left }) => {
          const index = Option.getOrElse(
            Array.findFirstIndex(
              kept,
              (_entry, position) =>
                base + position >= entry.number && points(base + position) <= left,
            ),
            () => kept.length,
          );
          return {
            picks: insert(unchanged(kept), index, [entry.pick]),
            surrendered: Array.map(paid.surrendered, (numberedPick) => numberedPick.number),
            slid: Option.some({ from: entry.number, to: base + index }),
            deficit: 0,
          };
        },
      });
    },
  };
};

// --- The draft ---------------------------------------------------------------

/**
 * The draft to run.
 *
 * @since 0.1.0
 */
export interface Draft {
  /** The picks, in order. */
  readonly picks: ReadonlyArray<Pick>;
  /** The players available, in no particular order. */
  readonly players: ReadonlyArray<Choice.AlternativeId>;
  /** Teams' claims on players. */
  readonly claims?: ReadonlyArray<Claim>;
  /** What matching a bid on a claimed player costs. Defaults to {@link matchFree}. */
  readonly matching?: Matching;
}

/**
 * What a team on the clock, or a team whose claimed player has been bid on,
 * is asked.
 *
 * @since 0.1.0
 */
export type Prompt = Data.TaggedEnum<{
  /** The team is on the clock. */
  Select: {
    /** The overall pick number. */
    readonly number: number;
    /** The pick being used. */
    readonly pick: Pick;
    /** The players still available. */
    readonly available: ReadonlyArray<Choice.AlternativeId>;
  };
  /** Another team has bid on a player the team claims. */
  Match: {
    /** The claimed player. */
    readonly player: Choice.AlternativeId;
    /** The bidding team. */
    readonly bidder: Choice.ActorId;
    /** The overall number of the bid's pick. */
    readonly number: number;
    /** What matching would cost. */
    readonly cost: number;
    /** What the team can pay with its remaining picks. */
    readonly budget: number;
  };
}>;

/**
 * Constructors and matchers for {@link Prompt}.
 *
 * @since 0.1.0
 */
export const Prompt = Data.taggedEnum<Prompt>();

/**
 * A team's answer.
 *
 * @since 0.1.0
 */
export type Response = Data.TaggedEnum<{
  /** Select `player` with the pick on the clock. */
  Select: {
    /** The player selected. */
    readonly player: Choice.AlternativeId;
  };
  /** Pass, forfeiting the team's remaining picks. */
  Pass: {};
  /** Match the bid on the team's claimed player. */
  Match: {};
  /** Let the bidding team have the claimed player. */
  Decline: {};
}>;

/**
 * Constructors and matchers for {@link Response}: `Response.Select({ player })`,
 * `Response.Pass()`, `Response.Match()`, `Response.Decline()`.
 *
 * @since 0.1.0
 */
export const Response = Data.taggedEnum<Response>();

/**
 * Why a draft does not allow an answer.
 *
 * - `PlayerUnavailable`: the player selected is not available.
 * - `BidPending`: another team has bid on a player the team claims, and the
 *   team must match or decline before anything else.
 * - `NoBid`: there is no bid to match or decline.
 *
 * @since 0.1.0
 */
export const InvalidResponseReason = Schema.Union([
  Schema.TaggedStruct("PlayerUnavailable", {
    /** The player selected. */
    player: alternativeId,
  }),
  Schema.TaggedStruct("BidPending", {
    /** The claimed player bid on. */
    player: alternativeId,
  }),
  Schema.TaggedStruct("NoBid", {}),
]);

/**
 * Why a draft does not allow an answer: the type of
 * {@link InvalidResponseReason}.
 *
 * @since 0.1.0
 */
export type InvalidResponseReason = typeof InvalidResponseReason.Type;

const describeInvalidResponse = Match.typeTags<InvalidResponseReason, string>()({
  PlayerUnavailable: ({ player }) => `player ${player} is not available`,
  BidPending: ({ player }) => `a bid on claimed player ${player} awaits a match or decline`,
  NoBid: () => "there is no bid to match or decline",
});

/**
 * An answer the draft's rules do not allow, with a tagged
 * {@link InvalidResponseReason} that `Effect.catchReason` can handle.
 *
 * @since 0.1.0
 */
export class InvalidResponse extends Schema.TaggedError<
  InvalidResponse,
  { readonly brand: unique symbol }
>()("InvalidResponse", {
  /** The team that answered. */
  team: actorId,
  /** Why the answer is not allowed. */
  reason: InvalidResponseReason,
}) {
  /** The reason in words. */
  override get message(): string {
    return `team ${this.team}: ${describeInvalidResponse(this.reason)}`;
  }
}

/**
 * A player drafted.
 *
 * @since 0.1.0
 */
export interface Selection {
  /** The overall pick number. */
  readonly number: number;
  /** The round the selection was made in. */
  readonly round: number;
  /** The team that drafted the player. */
  readonly team: Choice.ActorId;
  /** The player drafted. */
  readonly player: Choice.AlternativeId;
  /** The team whose bid the drafting team matched, for a matched claim. */
  readonly matchedBidBy: Option.Option<Choice.ActorId>;
}

/**
 * The completed draft.
 *
 * @since 0.1.0
 */
export interface Result {
  /** Every selection, in order. */
  readonly selections: ReadonlyArray<Selection>;
  /** The players nobody drafted. */
  readonly undrafted: ReadonlyArray<Choice.AlternativeId>;
  /** Every matched bid's payment, in order. */
  readonly payments: ReadonlyArray<Payment>;
  /** Each team's carried deficit, for teams that have one. */
  readonly deficits: Readonly<Record<Choice.ActorId, number>>;
}

/**
 * A bid on a claimed player, awaiting the claiming team's answer.
 *
 * @since 0.1.0
 */
export interface PendingBid {
  /** The claimed player bid on. */
  readonly player: Choice.AlternativeId;
  /** The claim the bid is against. */
  readonly claim: Claim;
  /** What matching would cost. */
  readonly cost: number;
}

/**
 * A draft in progress: the protocol's state.
 *
 * @since 0.1.0
 */
export interface State {
  /** The draft being run. */
  readonly draft: Draft;
  /** The picks still to be used, the one on the clock first. */
  readonly picks: ReadonlyArray<Pick>;
  /** The players still available. */
  readonly available: ReadonlyArray<Choice.AlternativeId>;
  /** The selections so far. */
  readonly selections: ReadonlyArray<Selection>;
  /** The matched bids' payments so far. */
  readonly payments: ReadonlyArray<Payment>;
  /** A bid awaiting the claiming team's answer. */
  readonly bid: Option.Option<PendingBid>;
}

const matchingOf = (draft: Draft) => draft.matching ?? matchFree;

const onTheClock = (state: State): number => state.selections.length + 1;

/** The picks after the one on the clock, numbered. */
const laterPicks = (state: State): ReadonlyArray<NumberedPick> =>
  Array.map(Array.drop(state.picks, 1), (pick, index) => ({
    pick,
    number: onTheClock(state) + 1 + index,
  }));

/**
 * Starts `draft`: validates it.
 *
 * @since 0.1.0
 */
export const start = (draft: Draft): Effect.Effect<State, InvalidDraft> => {
  const claims = draft.claims ?? [];
  const claimed = Array.map(claims, (claim) => claim.player);
  const unknown = Array.findFirst(claimed, (player) => !Array.contains(draft.players, player));
  if (Option.isSome(unknown)) {
    return Effect.fail(
      new InvalidDraft({ reason: { _tag: "UnknownPlayer", player: unknown.value } }),
    );
  }
  const repeated = Array.findFirst(claimed, (player, index) => claimed.indexOf(player) !== index);
  if (Option.isSome(repeated)) {
    return Effect.fail(
      new InvalidDraft({ reason: { _tag: "DuplicateClaim", player: repeated.value } }),
    );
  }
  return Effect.succeed({
    draft,
    picks: draft.picks,
    available: Array.dedupe(draft.players),
    selections: [],
    payments: [],
    bid: Option.none(),
  });
};

const select = (
  state: State,
  pick: Pick,
  player: Choice.AlternativeId,
  team: Choice.ActorId,
  matchedBidBy: Option.Option<Choice.ActorId>,
): State => ({
  ...state,
  available: Array.filter(state.available, (part) => part !== player),
  selections: Array.append(state.selections, {
    number: onTheClock(state),
    round: pick.round,
    team,
    player,
    matchedBidBy,
  }),
});

const invalid = (team: Choice.ActorId, reason: InvalidResponseReason) =>
  Effect.fail(new InvalidResponse({ team, reason }));

/** The claiming team takes the player at the bid's pick and pays for it. */
const matchBid = (state: State, pick: Pick, bid: PendingBid): State => {
  const selected = select(state, pick, bid.player, bid.claim.team, Option.some(pick.team));
  const settlement = matchingOf(state.draft).pay(laterPicks(selected), bid.claim.team, bid.cost);
  return {
    ...selected,
    bid: Option.none(),
    picks: [pick, ...settlement.picks],
    payments: Array.append(state.payments, {
      team: bid.claim.team,
      player: bid.player,
      cost: bid.cost,
      surrendered: settlement.surrendered,
      slid: settlement.slid,
      deficit: settlement.deficit,
    }),
  };
};

const respondToBid = (
  state: State,
  pick: Pick,
  bid: PendingBid,
  response: Response,
): Effect.Effect<State, InvalidResponse> =>
  Response.$match(response, {
    Match: () => Effect.succeed(matchBid(state, pick, bid)),
    Decline: () =>
      Effect.succeed({
        ...select(state, pick, bid.player, pick.team, Option.none()),
        picks: Array.drop(state.picks, 1),
        bid: Option.none(),
      }),
    Select: () => invalid(bid.claim.team, { _tag: "BidPending", player: bid.player }),
    Pass: () => invalid(bid.claim.team, { _tag: "BidPending", player: bid.player }),
  });

const respondOnTheClock = (
  state: State,
  pick: Pick,
  response: Response,
): Effect.Effect<State, InvalidResponse> =>
  Response.$match(response, {
    Select: ({ player }) => {
      if (!Array.contains(state.available, player)) {
        return invalid(pick.team, { _tag: "PlayerUnavailable", player });
      }
      const claim = Array.findFirst(
        state.draft.claims ?? [],
        (current) => current.player === player && current.team !== pick.team,
      );
      return Effect.succeed(
        Option.match(claim, {
          onNone: (): State => ({
            ...select(state, pick, player, pick.team, Option.none()),
            picks: Array.drop(state.picks, 1),
          }),
          onSome: (current): State => ({
            ...state,
            bid: Option.some({
              player,
              claim: current,
              cost: matchingOf(state.draft).cost(onTheClock(state)),
            }),
          }),
        }),
      );
    },
    Pass: () =>
      Effect.succeed({
        ...state,
        picks: Array.filter(state.picks, (part) => part.team !== pick.team),
      }),
    Match: () => invalid(pick.team, { _tag: "NoBid" }),
    Decline: () => invalid(pick.team, { _tag: "NoBid" }),
  });

/**
 * The draft as a sequential {@link Choice.Protocol}.
 *
 * @since 0.1.0
 */
export const protocol: Choice.Protocol<State, Prompt, Response, Result, InvalidResponse> = {
  name: "Draft",
  next: (state) =>
    Option.match(state.bid, {
      onSome: (bid): Option.Option<Choice.Turn<Prompt>> =>
        Option.map(Array.head(state.picks), (pick) => ({
          actor: bid.claim.team,
          prompt: Prompt.Match({
            player: bid.player,
            bidder: pick.team,
            number: onTheClock(state),
            cost: bid.cost,
            budget: matchingOf(state.draft).budget(laterPicks(state), bid.claim.team),
          }),
        })),
      onNone: () =>
        Array.isReadonlyArrayEmpty(state.available)
          ? Option.none()
          : Option.map(Array.head(state.picks), (pick) => ({
              actor: pick.team,
              prompt: Prompt.Select({
                number: onTheClock(state),
                pick,
                available: state.available,
              }),
            })),
    }),
  respond: (state, response) =>
    Option.match(Array.head(state.picks), {
      onNone: () => Effect.succeed(state),
      onSome: (pick) =>
        Option.match(state.bid, {
          onSome: (bid) => respondToBid(state, pick, bid, response),
          onNone: () => respondOnTheClock(state, pick, response),
        }),
    }),
  finish: (state) => ({
    selections: state.selections,
    undrafted: state.available,
    payments: state.payments,
    deficits: Record.filter(
      Array.reduce(state.payments, Record.empty<Choice.ActorId, number>(), (all, payment) => ({
        ...all,
        [payment.team]: (all[payment.team] ?? 0) + payment.deficit,
      })),
      (deficit) => deficit > 0,
    ),
  }),
};

/**
 * Runs `draft` to the end, asking `agent` each team's choices.
 *
 * @since 0.1.0
 */
export const run = <E, R>(
  draft: Draft,
  agent: Choice.Agent<Prompt, Response, E, R>,
): Effect.Effect<Result, InvalidDraft | InvalidResponse | E, R> =>
  Effect.flatMap(start(draft), (state) => Choice.play(protocol, state, agent));

/**
 * An {@link Choice.Agent} for every team that drafts from a ranking of
 * players, best first: each team takes its highest-ranked available player
 * (passing once none of its ranking is left), and decides whether to match a
 * bid with `match`, which by default matches whenever the team's remaining
 * picks cover the cost.
 *
 * @since 0.1.0
 */
export const byRanking =
  (
    ranking: (team: Choice.ActorId) => ReadonlyArray<Choice.AlternativeId>,
    match: (team: Choice.ActorId, prompt: Data.TaggedEnum.Value<Prompt, "Match">) => boolean = (
      _team,
      prompt,
    ) => prompt.budget >= prompt.cost,
  ): Choice.Agent<Prompt, Response> =>
  (turn) =>
    Effect.succeed(
      Prompt.$match(turn.prompt, {
        Match: (prompt) => (match(turn.actor, prompt) ? Response.Match() : Response.Decline()),
        Select: ({ available }) =>
          Option.match(
            Array.findFirst(ranking(turn.actor), (player) => Array.contains(available, player)),
            {
              onNone: () => Response.Pass(),
              onSome: (player) => Response.Select({ player }),
            },
          ),
      }),
    );
