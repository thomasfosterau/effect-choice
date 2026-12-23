---
"@thomasfosterau/effect-choice": minor
---

Correct results on inputs that used to give a wrong answer, crash or hang; errors that say what is wrong as data; and much faster counts and tenders.

**Breaking, with how to migrate:**

- An approval ballot is a `HashSet` of candidates (`Vote.ApprovalBallot`), not an array, and `Vote.approval` ignores unknown candidates wherever they are listed instead of stopping at the first. Pass `HashSet.fromIterable(ballot)`. `Vote.Method` takes the ballot type as a parameter, by default the ranked `Ballot`.
- `TieBreak.lot`, the default, draws from a cryptographically secure source, so `Random.withSeed` no longer fixes it. For repeatable draws provide the new `TieBreak.seededLot`.
- `TieUnresolved` has a tagged `context` and the `tied` values themselves, in place of `reason` and a number. A tie rule's `choose`, and `TieBreak.choose`, take a `TieContext` in place of a string: use `{ _tag: "Other", description }` in a mechanism of your own.
- The `reason` of `InvalidElection`, `InvalidAuction`, `InvalidBid`, `InvalidClockResponse`, `InvalidDraft` and `InvalidResponse` is a tagged union that works with `Effect.catchReason`. The text is in `message`.
- `Vote.stv` fails with `InvalidElection` when the quota or `minimumPreferences` is not a positive whole number.
- `Auction.dutch` and `Auction.english` can fail with `InvalidAuction`: a clock whose step is not positive used to run for ever.

**Fixes and additions:**

- A tie for the last vacancy among candidates at quota goes to the tie rule instead of ballot-paper order, and `hareQuota` is at least 1.
- `Auction.run` no longer dies on very large tenders. Clearing many price levels, scoring ballots and validating them no longer take quadratic time; drawing many lots within one price level still does.
- `Draft.Pick` and `Draft.Claim` take their kinds as a type parameter, and `linear` and `snake` document how they round `rounds`.
