import { describe, expect, it } from "vitest";
import { contradictsOutcome, firstAnswer, inventsNumbers, wholeSentences } from "../api/write";
import { pickHandwrittenReview, type ReviewInput } from "../src/replay/fallbacks";

const base: ReviewInput = {
  endReason: "battery_dead",
  money: 48000,
  startingMoney: 48000,
  familyLoss: 0,
  codesSentToThief: 0,
  phoneLocked: false,
  timesLocked: 0,
  pinGuessed: false,
  email: "yours",
  chat: "yours",
  simBlocked: false,
  bankFrozen: false,
  familyWarned: false,
  item: "ginger",
  predictionsCorrect: 0,
  movesCompleted: [],
};

describe("asking the writer", () => {
  const after = <T,>(ms: number, value: T) => () => new Promise<T>((done) => setTimeout(() => done(value), ms));
  const fails = (ms: number) => () => new Promise<string>((_, no) => setTimeout(() => no(new Error("down")), ms));

  it("starts a second request when the first is slow and takes whichever is ready", async () => {
    expect(await firstAnswer([after(400, "slow"), after(10, "quick")], 30, 1000)).toBe("quick");
    expect(await firstAnswer([after(10, "first"), after(1, "second")], 60, 1000)).toBe("first");
  });

  it("moves on at once after a failure and gives up on time", async () => {
    expect(await firstAnswer([fails(5), after(5, "backup")], 5000, 1000)).toBe("backup");
    await expect(firstAnswer([fails(2), fails(2)], 50, 500)).rejects.toThrow("down");
    await expect(firstAnswer([after(900, "late")], 5000, 40)).rejects.toThrow("writer_timeout");
  });
});

describe("figures in a live review", () => {
  const facts = "I got away with 26000 rupees in total. His mother sent me 18000 rupees of that. Times the owner locked the phone: 2.";

  it("accepts the night's own figures however they're written", () => {
    for (const text of ["Got 26,000 in all.", "Mother sent 18k.", "Locked out twice, then once more for luck.", "Lovely stay."]) expect(inventsNumbers(text, facts)).toBe(false);
  });

  it("rejects figures that never happened", () => {
    for (const text of ["The owner locked me out three times.", "Left with 30,000.", "Locked out thrice."]) expect(inventsNumbers(text, facts)).toBe(true);
  });
});

describe("a live review against the result", () => {
  it("can't say he left with nothing while he holds an account", () => {
    const text = "Came away with nothing. Dreadful stay.";
    expect(contradictsOutcome(text, { ...base, email: "his" })).toBe(true);
    expect(contradictsOutcome(text, { ...base, chat: "his" })).toBe(true);
    expect(contradictsOutcome(text, base)).toBe(false);
    expect(contradictsOutcome("There was nothing left to try. I kept the email.", { ...base, email: "his" })).toBe(false);
  });

  it("can't say he was locked out of a phone that was open, or kept an email that was recovered", () => {
    expect(contradictsOutcome("Finally locked out of everything.", { ...base, timesLocked: 1 })).toBe(true);
    expect(contradictsOutcome("I was locked out.", base)).toBe(true);
    expect(contradictsOutcome("At least I still have the email.", { ...base, email: "safe" })).toBe(true);
  });
});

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
    expect(pickHandwrittenReview({ ...base, endReason: "locked_out", phoneLocked: true, timesLocked: 1, bankFrozen: true }, 3).stars).toBe(1);
  });
});
