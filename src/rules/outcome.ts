import { STARTING_MONEY_WIN_THRESHOLD, type Run } from "./types";

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** The one definition of winning, used by the ending, the receipt, the sound, the review and the streak. */
export function isWin(money: number, familyLoss: number): boolean {
  return money >= STARTING_MONEY_WIN_THRESHOLD && familyLoss === 0;
}

export type Outcome = {
  won: boolean;
  stolen: number;
  headline: string;
  spoken: string;
  printed: string;
};

export function judgeRun(run: Run): Outcome {
  const stolen = run.startingMoney - run.money + run.familyLoss;
  const won = isWin(run.money, run.familyLoss);
  const empty = run.money === 0;
  const died = run.endReason === "battery_dead";

  const headline = stolen === 0 ? "He got nothing" : empty ? "He took everything" : won ? `You kept ${rupees(run.money)}` : `He got away with ${rupees(stolen)}`;
  let spoken: string;
  if (won) {
    spoken = died
      ? stolen === 0
        ? "The battery's dead, and he got nothing."
        : `The battery's dead. You kept ${rupees(run.money)}.`
      : "Locked out. He's left with a torch and a calculator.";
  } else if (empty) spoken = died ? "The battery's dead. There was nothing left to take anyway." : "He's done. There's nothing left to take.";
  else spoken = died ? `The battery's dead. He'd already taken ${rupees(stolen)}.` : `You stopped him, but he'd already taken ${rupees(stolen)}.`;
  const printed = died ? "BATTERY DIED" : won ? "HE'S LOCKED OUT" : empty ? "NOTHING LEFT TO TAKE" : "STOPPED TOO LATE";
  return { won, stolen, headline, spoken, printed };
}
