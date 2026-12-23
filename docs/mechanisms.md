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

A rule of your own needs only `choose`, which picks one of the tied values. Give it an `order` as well, which puts them all in order at once, if it has to draw many from a very large tie. A mechanism of your own settles a tie with `TieBreak.choose`, or `TieBreak.draw` to take several.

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
