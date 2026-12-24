---
"@thomasfosterau/effect-choice": minor
---

Tenders draw many lots at one price quickly, and reject a meaningless reserve or minimum bid.

- **Breaking:** `Auction.run` fails with `InvalidAuction`, for the new reasons `InvalidReserve` and `InvalidMinimumBid`, when the reserve is `NaN` or `minimumBid` is not a positive whole number of units. A `NaN` reserve used to reject every bid, and a negative minimum let through bids for negative quantities. If you match on every `InvalidAuctionReason`, handle the two new ones.
- A tie rule can have an `order`, which puts all the tied values in order at once. `lot`, `seededLot` and `first` have one, so drawing many bids from one price level no longer takes quadratic time. A rule with only `choose` works as before; one made by spreading a built-in rule and replacing its `choose` must replace or drop its `order` too.
- `TieBreak.draw` takes tied values in the rule's order until an amount is used up, for mechanisms of your own.
- Where several lots are drawn at one price, `seededLot` gives a different (still repeatable) result for the same seed.
