import { describe, expect, it } from "vitest";
import { wholeSentences } from "../api/write";
import { pickHandwrittenReview, type ReviewInput } from "../src/replay/fallbacks";

const base: ReviewInput = {
  endReason: "battery_dead",
  money: 48000,
  startingMoney: 48000,
  familyLoss: 0,
  codesSentToThief: 0,
  phoneLocked: false,
  simBlocked: false,
  bankFrozen: false,
  familyWarned: false,
  item: "ginger",
  predictionsCorrect: 0,
  movesCompleted: [],
};

describe("live review", () => {
  it("never ends in the middle of a word", () => {
    const long = `${"The bank froze my account at once. ".repeat(6)}And a family v`;
    const out = wholeSentences(long, 200);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.endsWith(".")).toBe(true);
    expect(wholeSentences("Short and sweet", 200)).toBe("Short and sweet");
  });
});

describe("handwritten review", () => {
  it("only mentions things that happened", () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const quiet = pickHandwrittenReview(base, seed).text;
      expect(quiet).not.toMatch(/locked|SIM|bank|mother|code/i);
      const loss = pickHandwrittenReview({ ...base, money: 8000, familyLoss: 12000, codesSentToThief: 2 }, seed);
      expect(loss.text).toContain("₹52,000");
      expect(loss.stars).toBe(5);
      expect(loss.text).not.toMatch(/SIM died|locked itself/);
    }
  });

  it("gives one star when nothing was taken", () => {
    expect(pickHandwrittenReview({ ...base, endReason: "locked_out", phoneLocked: true, bankFrozen: true }, 3).stars).toBe(1);
  });
});
