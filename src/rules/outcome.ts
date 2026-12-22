import { STARTING_MONEY_WIN_THRESHOLD, type Run } from "./types";

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** The one definition of winning, used by the ending, the receipt, the sound, the review and the streak. */
export function isWin(money: number, familyLoss: number): boolean {
  return money >= STARTING_MONEY_WIN_THRESHOLD && familyLoss === 0;
}

export type Outcome = {
  won: boolean;
  stolen: number;
  /** The most important thing that happened. */
  headline: string;
  /** Everything the headline leaves out: Amma's money and what he still controls. */
  detail: string;
  spoken: string;
  printed: string;
};

/** What he still controls when the night ends. Something you took back doesn't count. */
export function stillHis(run: Pick<Run, "email" | "chat" | "upi">): string[] {
  return [run.email === "his" ? "email" : "", run.chat === "his" ? "chat" : "", run.upi === "his" ? "payment PIN" : ""].filter(Boolean);
}

const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * Winning is about money. The words say what was saved and what was lost, so saving the money
 * never hides a stolen account, and "nothing" is only said when it's true.
 */
export function judgeRun(run: Run): Outcome {
  const stolen = run.startingMoney - run.money + run.familyLoss;
  const won = isWin(run.money, run.familyLoss);
  const died = run.endReason === "battery_dead";
  const his = stillHis(run);
  const untouched = stolen === 0 && his.length === 0;
  const fromAmma = run.familyLoss > 0;
  const yoursIntact = run.money === run.startingMoney;

  let headline: string;
  if (untouched && !run.messagesRead) headline = "He got nothing";
  else if (stolen === 0) headline = `You saved all ${rupees(run.money)}`;
  else if (run.money === 0) headline = "Your account was emptied";
  else if (won) headline = `You kept ${rupees(run.money)}`;
  else if (fromAmma && yoursIntact) headline = `He got ${rupees(run.familyLoss)} from Amma`;
  else headline = `He got away with ${rupees(stolen)}`;

  const family = !fromAmma ? "Amma's money is safe." : yoursIntact ? `Your own ${rupees(run.money)} is safe.` : `Amma lost ${rupees(run.familyLoss)}.`;
  const accounts = his.length > 0 ? `He still has your ${list(his)}.` : untouched && run.messagesRead ? "All he did was read your messages." : "Your email and chat are yours.";
  const detail = `${family} ${accounts}`;

  const opener = died ? "The battery's dead." : run.phoneLocked ? "He's locked out." : "He's out of moves.";
  const spoken = `${opener} ${headline}${won && his.length > 0 ? `, but he still has your ${list(his)}` : ""}.`;
  const printed = died ? "BATTERY DIED" : run.phoneLocked ? "HE'S LOCKED OUT" : run.money === 0 ? "NOTHING LEFT TO TAKE" : "NO MOVES LEFT";
  return { won, stolen, headline, detail, spoken, printed };
}
