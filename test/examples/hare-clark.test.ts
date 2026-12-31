import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";
import { Choice } from "@thomasfosterau/effect-choice";
import * as HareClark from "../../examples/hare-clark.ts";

const firstAlternativeId = Choice.AlternativeId("a");
const secondAlternativeId = Choice.AlternativeId("b");
const thirdAlternativeId = Choice.AlternativeId("c");
const election = {
  seats: 2,
  candidates: Array.map([firstAlternativeId, secondAlternativeId, thirdAlternativeId], (id) => ({
    id,
    name: id,
  })),
};
const ballots = [
  ...Array.replicate([firstAlternativeId, secondAlternativeId], 4),
  ...Array.replicate([firstAlternativeId, thirdAlternativeId], 2),
  ...Array.replicate([secondAlternativeId], 2),
  ...Array.replicate([thirdAlternativeId, secondAlternativeId], 3),
];

describe("count", () => {
  it.effect("counts with the last-bundle rules", () =>
    Effect.gen(function* () {
      const result = yield* HareClark.count(election, ballots);
      expect(result.quota).toBe(4);
      // b's exclusion runs one count per transfer value: 1, then 1/3.
      expect(Array.map(result.counts, (count) => count.action._tag)).toEqual([
        "FirstPreferences",
        "Surplus",
        "Exclusion",
        "Exclusion",
      ]);
      expect(result.elected).toEqual([firstAlternativeId, thirdAlternativeId]);
    }),
  );

  it.effect("needs as many preferences as vacancies in Tasmania", () =>
    Effect.gen(function* () {
      const act = yield* HareClark.count(election, ballots, "ACT");
      const tasmania = yield* HareClark.count(election, ballots, "Tasmania");
      expect(act.informal).toBe(0);
      expect(tasmania.informal).toBe(2);
    }),
  );
});
