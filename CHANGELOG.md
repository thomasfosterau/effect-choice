# @thomasfosterau/effect-choice

## 0.2.0

### Minor Changes

- [#39](https://github.com/thomasfosterau/effect-choice/pull/39) [`cdcd5e7`](https://github.com/thomasfosterau/effect-choice/commit/cdcd5e77d46cd56a0f0e7abf62b09fc7ab226eb8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Tally`, `Apportionment` and `TieBreak.highest`.

  - `Tally` counts weighted ballots quickly, for polls and simulations: plurality, approval, Borda, two rounds, instant runoff and the single transferable vote.
  - `Apportionment` shares seats among parties by D'Hondt, Sainte-Laguë, modified Sainte-Laguë, Hare, Droop or a method of your own, and fills the list tier of a mixed-member house, with overhang kept or levelled.
  - `TieBreak.highest` takes the values with the highest scores, and asks the tie rule only when the last places are tied.

  Nothing that was there before changes.

### Patch Changes

- [#37](https://github.com/thomasfosterau/effect-choice/pull/37) [`547f0d7`](https://github.com/thomasfosterau/effect-choice/commit/547f0d7bad171aca7022e11ec1116e47c3d2c2a8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

## 0.1.0

### Minor Changes

- [#31](https://github.com/thomasfosterau/effect-choice/pull/31) [`2b7af43`](https://github.com/thomasfosterau/effect-choice/commit/2b7af4396693d1b8da0b84959eab8d5945664c55) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Tenders draw many lots at one price quickly, and reject a meaningless reserve or minimum bid.

  - **Breaking:** `Auction.run` fails with `InvalidAuction`, for the new reasons `InvalidReserve` and `InvalidMinimumBid`, when the reserve is `NaN` or `minimumBid` is not a positive whole number of units. A `NaN` reserve used to reject every bid, and a negative minimum let through bids for negative quantities. If you match on every `InvalidAuctionReason`, handle the two new ones.
  - A tie rule can have an `order`, which puts all the tied values in order at once. `lot`, `seededLot` and `first` have one, so drawing many bids from one price level no longer takes quadratic time. A rule with only `choose` works as before; one made by spreading a built-in rule and replacing its `choose` must replace or drop its `order` too.
  - `TieBreak.draw` takes tied values in the rule's order until an amount is used up, for mechanisms of your own.
  - Where several lots are drawn at one price, `seededLot` gives a different (still repeatable) result for the same seed.

- [#1](https://github.com/thomasfosterau/effect-choice/pull/1) [`2e9e4a6`](https://github.com/thomasfosterau/effect-choice/commit/2e9e4a669686e11bdbfbc5a87b0dd225f533fa32) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - First release: the `Choice` model of actors choosing outcomes (sealed mechanisms, sequential protocols and agents), `TieBreak` rules, and three families of mechanisms built on it, each with configurable rules. `Vote`: first past the post, plurality (SNTV), approval, Borda, instant runoff and the single transferable vote (Droop or Hare quota; last-bundle, inclusive or weighted inclusive Gregory surpluses; exclusions by transfer value or all at once). `Auction`: sealed-bid multi-unit auctions (pay-as-bid, uniform or first-rejected/Vickrey pricing; reserves; pro rata or by-lot rationing; higher- or lower-is-better bids) and Dutch and English clock auctions. `Draft`: linear and snake drafts with inserted and traded picks, and claims on players matched for free, by forfeit or with a points bill.

- [#30](https://github.com/thomasfosterau/effect-choice/pull/30) [`217604b`](https://github.com/thomasfosterau/effect-choice/commit/217604b56bb28fb9cb15ee02a206dac16e4eced3) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Correct results on inputs that used to give a wrong answer, crash or hang; errors that say what is wrong as data; and much faster counts and tenders.

  **Breaking, with how to migrate:**

  - An approval ballot is a `HashSet` of candidates (`Vote.ApprovalBallot`), not an array, and `Vote.approval` ignores unknown candidates wherever they are listed instead of stopping at the first. Pass `HashSet.fromIterable(ballot)`. `Vote.Method` takes the ballot type as a parameter, by default the ranked `Ballot`.
  - `TieBreak.lot`, the default, draws from a cryptographically secure source, so `Random.withSeed` no longer fixes it. For repeatable draws provide the new `TieBreak.seededLot`.
  - `TieUnresolved` has a tagged `context` and the `tied` values themselves, in place of `reason` and a number. A tie rule's `choose`, and `TieBreak.choose`, take a `TieContext` in place of a string: use `{ _tag: "Other", description }` in a mechanism of your own.
  - The `reason` of `InvalidElection`, `InvalidAuction`, `InvalidBid`, `InvalidClockResponse`, `InvalidDraft` and `InvalidResponse` is a tagged union that works with `Effect.catchReason`. The text is in `message`.
  - `Vote.stv` fails with `InvalidElection` when the quota or `minimumPreferences` is not a positive whole number.
  - `Auction.dutch` and `Auction.english` can fail with `InvalidAuction`: a clock whose step is not positive used to run for ever.

  **Fixes and additions:**

  - A tie for the last vacancy among candidates at quota goes to the tie rule instead of ballot-paper order, and `hareQuota` is at least 1.
  - `Auction.run` no longer dies on very large tenders. Clearing many price levels, scoring ballots and validating them no longer take quadratic time.
  - `Draft.Pick` and `Draft.Claim` take their kinds as a type parameter, and `linear` and `snake` document how they round `rounds`.
