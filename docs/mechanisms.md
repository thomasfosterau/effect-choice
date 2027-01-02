# The mechanisms

Each mechanism is a way for actors to choose outcomes, with rules you configure. This page lists the rules each module offers and where it simplifies them. The module doc comments go into more detail, and [`examples/`](https://github.com/thomasfosterau/effect-choice/tree/trunk/examples) shows real-world systems assembled from them.

## Ties and errors

A tie that a mechanism's own rules can't settle goes to the `TieBreak` rule in context.

| Rule        | Settles a tie by                                                                                                                         |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `lot`       | The default: drawing lots from a cryptographically secure source, so nobody can predict the draw. `Random.withSeed` has no effect on it. |
| `seededLot` | Drawing lots with Effect's `Random`, repeatable under `Random.withSeed`: for tests and for counts that must be repeatable.               |
| `first`     | Taking the first in the order the mechanism found them.                                                                                  |
| `refuse`    | Failing with `TieUnresolved`, whose `context` says what the tie is about and whose `tied` lists what is tied.                            |

A rule of your own needs only `choose`, which picks one of the tied values. Give it an `order` as well, which puts them all in order at once, if it has to draw many from a very large tie. A mechanism of your own settles a tie with `TieBreak.choose`, `TieBreak.draw` to take several, or `TieBreak.highest` to take those with the highest scores.

Every `Invalid*` error has a tagged `reason`, so `Effect.catchReason("InvalidElection", "InvalidSeats", …)` handles one kind of mistake, and a `message` that puts it in words.

## Elections (`Vote`)

Voters' ballots list candidates in order of preference. Preferences count up to the first unknown or repeated candidate, and a ballot needs at least `minimumPreferences` of them to be formal (default 1). An approval ballot is instead a `HashSet` of the candidates the voter approves of, with no order: unknown candidates are ignored, and it is formal if any known candidate is left. If no ballot is formal, every candidate ties on nothing and the `TieBreak` rule decides.

| Method                          | Rule                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `firstPastThePost`              | One seat: the most first preferences wins.                                                                         |
| `plurality`                     | The `seats` candidates with the most first preferences. With more than one seat, the single non-transferable vote. |
| `approval`                      | One point for each known candidate in a ballot's set. The `seats` most approved are elected.                       |
| `borda`                         | With `n` candidates, `n - 1` points for a first preference, `n - 2` for a second, and so on.                       |
| `instantRunoff(rules)`          | One seat, by the single transferable vote.                                                                         |
| `stv(election, ballots, rules)` | The single transferable vote, with the rules below.                                                                |

| STV rule       | Options                                                                                                                                                                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quota`        | `droopQuota` (the default), `floor(formal / (seats + 1)) + 1`; `hareQuota`, `ceil(formal / seats)` and at least 1; or your own function, which must return a positive whole number.                                                                                                       |
| `surplus`      | `"WeightedInclusive"` (the default): every paper, each parcel at its own value times surplus over total. `"Inclusive"`: every paper at surplus over papers. `"LastBundle"`: only the parcel that reached quota, at surplus over its continuing papers, capped at the value it arrived at. |
| `exclusion`    | `"AllAtOnce"` (the default), or `"ByTransferValue"`: one count per value, highest first.                                                                                                                                                                                                  |
| `surplusOrder` | `"Largest"` (the default) or `"ElectionOrder"`.                                                                                                                                                                                                                                           |
| Every count    | Each recipient gets the floor of its papers times their value. Exhausted papers and fractions lost to rounding are set aside, so the totals plus the set-aside always equal the formal vote. Values are exact `Rational`s.                                                                |
| Election       | A candidate is elected at quota and gets no more papers. When the continuing candidates are no more than the vacancies left, they're all elected.                                                                                                                                         |
| Ties           | Decided by the most recent count at which the tied candidates' totals differed, then by the `TieBreak` rule. The same goes for a tie for the last vacancy when a low quota lets more candidates reach it than there are vacancies.                                                        |

Scoring methods send ties straight to the `TieBreak` rule.

## Weighted ballots (`Tally`)

`Vote` counts as electoral law does: whole votes, exact fractions, and a record of every paper. `Tally` is for counting a great many ballots quickly when that isn't needed, as in a poll, a simulation or a forecast. A ballot stands for any amount of votes, candidates are positions from 0, and votes are floating-point numbers. The same ballots in the same order always give exactly the same result.

| Method          | Rule                                                                                                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plurality`     | The `seats` candidates with the most first preferences.                                                                                                                                                                                   |
| `approval`      | The `seats` candidates with the most approvals.                                                                                                                                                                                           |
| `borda`         | With `n` candidates, `n - 1` points for a first preference, `n - 2` for a second, and so on.                                                                                                                                              |
| `twoRound`      | One seat. More than half of the first round wins it; otherwise the top two go to a second round, on the same ballots or on ones of their own.                                                                                             |
| `instantRunoff` | One seat. The lowest candidate is excluded until one has more than half of the votes still in the count.                                                                                                                                  |
| `stv`           | Everyone at the quota is elected, and their surpluses move together, each ballot at its value times surplus over votes (weighted inclusive Gregory). Otherwise the lowest is excluded. When no more are left than seats, all are elected. |

| Rule            | Options                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quota` (`stv`) | `droopQuota` (the default), a billionth of the vote over the exact `votes / (seats + 1)`; `hareQuota`, `votes / seats`; or your own function.                               |
| `lookBack`      | How many earlier rounds decide which of the tied lowest candidates goes, before the `TieBreak` rule. Every round by default; `0` sends a tie straight to the rule.          |
| Checked ballots | A weight that is negative or not finite, an unknown candidate or one named twice fails with `InvalidCount`. Unlike in `Vote`, nothing is informal. A short ballot runs out. |

Every other tie goes straight to the `TieBreak` rule.

## Sharing seats (`Apportionment`)

Parties are positions in an array, their votes are any numbers from 0 up, and a party without votes never gets a seat by its share. Ties go to the `TieBreak` rule.

| Method                | Rule                                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `dHondt`              | Highest averages with divisors 1, 2, 3 and so on.                                                                             |
| `sainteLague`         | Highest averages with divisors 1, 3, 5 and so on.                                                                             |
| `modifiedSainteLague` | The same, with a first divisor of 1.4.                                                                                        |
| `hare`                | Largest remainders with a quota of `votes / seats`.                                                                           |
| `droop`               | Largest remainders with a quota of `votes / (seats + 1)`, not rounded. A seat too many goes back from the smallest remainder. |
| `highestAverages`     | Your own divisors.                                                                                                            |
| `largestRemainders`   | Your own quota.                                                                                                               |

`mixedMember` adds list seats to the seats won in districts. Thresholds are yours to decide: say which parties are `eligible`.

| `tiers`         | Rule                                                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Parallel`      | The list seats are shared on list votes alone.                                                                                                                                                                                 |
| `KeepOverhang`  | Each party gets its share of the whole house, or the districts it won if that is more. Overhang seats make the house larger.                                                                                                   |
| `LevelOverhang` | The house first grows a seat at a time until every party's share covers its districts, or until it is `largestHouse` times its first size (default 3). Whatever overhang is left then is kept.                                 |
| Outside parties | In both compensating rules, districts won by a party that isn't eligible come off the top before the rest is shared. Under `LevelOverhang` so do those of a party without list votes, which no house is large enough to level. |

Seats are shared across the whole house: regional lists, and seats that stay with a region, are not modelled.

## Auctions (`Auction`)

### Sealed bids (`run`, `mechanism`)

Each bid is a quantity at a price. The supply goes to the best bids first.

| Rule                 | Options                                                                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `better`             | `"Highest"` (the default) or `"Lowest"`, for bids made in yields or rates.                                                                                                                                        |
| `reserve`            | Bids worse than it are rejected.                                                                                                                                                                                  |
| `rationing`          | At the marginal price, `"ProRata"` (the default) in whole units, with units left by rounding going to the largest remainders; or `"ByLot"`, whole bids in an order the `TieBreak` rule draws.                     |
| `pricing`            | `payAsBid` (the default; discriminatory), `uniform` (the marginal accepted price), `firstRejected` (the best price rejected for want of supply, else the reserve: with one unit, a Vickrey auction), or your own. |
| `unit`, `minimumBid` | Quantities are whole multiples of the unit, and at least the minimum, itself a positive whole number of units.                                                                                                    |
| Reported             | Each bid's allocation and price, the marginal price, the share allocated at the margin, the weighted average price and the coverage ratio.                                                                        |

### Clock auctions (`dutch`, `english`)

The auctioneer calls a price and asks each bidder in turn, as a sequential `Choice.Protocol`. Settings that could keep the auction from ending or make it meaningless (a step that isn't positive, a floor above the start, a supply that isn't a positive whole number, a bidder listed twice) fail with `InvalidAuction`.

| Auction   | Rule                                                                                                                                                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dutch`   | The price falls by `step` from `start` to `floor`. At each price every bidder is asked how many units it takes. Takes at one price that exceed what is left are filled whole, in an order the `TieBreak` rule draws. Each buyer pays the price it took at.                           |
| `english` | One item. The price rises by `step` from `start`, and every bidder still in is asked whether it stays. The last one in buys at that price. If everyone drops out at once, the `TieBreak` rule picks among those still in at the previous price. If nobody opens, the item is unsold. |

`truthful` is an agent that bids up to each bidder's private value.

## Drafts (`Draft`)

Teams take turns choosing players with the picks they hold, as a sequential `Choice.Protocol`.

| Rule       | Options                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order      | `linear` (the same order every round) or `snake` (reversed every other round), then reshaped with `insert` (priority or compensation picks) and `trade`. A traded pick keeps its place and remembers its original team.                                                                                                                                                                              |
| Claims     | A team may claim a player. When another team selects them, that is a bid; if the claiming team matches, it gets the player at that pick, the bidder's pick and every later one move back a place, and the bidder chooses again.                                                                                                                                                                      |
| `matching` | `matchFree` (the default), `matchByForfeit` (the matching team's next pick), or `matchWithPoints({ points, discount })`: the bid pick's points less the discount, paid with later picks. Picks worth no more than what's still owed are surrendered, the one that finishes the payment slides back to the first place worth no more than its remaining points, and anything still owed is a deficit. |
| Passing    | A team that passes gives up its remaining picks.                                                                                                                                                                                                                                                                                                                                                     |

`byRanking` is an agent that drafts from a ranking of players. To use real teams' decisions, provide any `Choice.Agent<Prompt, Response>` instead.
