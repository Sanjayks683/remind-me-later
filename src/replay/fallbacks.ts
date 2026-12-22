import type { BusItem, BusScenario, MoveId } from "../rules/types";

export const HANDWRITTEN_OPENINGS: BusScenario[] = [
  {
    ammaMessage: "On your way home get curry leaves.",
    item: "curry leaves",
    rechargeAmount: 349,
    otherAmounts: [239, 449],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Semester fee due Monday.",
    friendMessage: "Sitting in the back row?",
    source: "handwritten",
  },
  {
    ammaMessage: "Grab fresh coriander near the signal before coming up.",
    item: "coriander",
    rechargeAmount: 299,
    otherAmounts: [199, 399],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Hostel dues open till Friday.",
    friendMessage: "Bus 219 is late again.",
    source: "handwritten",
  },
  {
    ammaMessage: "Pick up green chillies, we are out.",
    item: "green chillies",
    rechargeAmount: 399,
    otherAmounts: [239, 599],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Card auto-debit on the 25th.",
    friendMessage: "Reach before dinner?",
    source: "handwritten",
  },
  {
    ammaMessage: "Bring a piece of ginger for chai tonight.",
    item: "ginger",
    rechargeAmount: 239,
    otherAmounts: [199, 349],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Exam fee reminder.",
    friendMessage: "Don't miss your stop.",
    source: "handwritten",
  },
  {
    ammaMessage: "Get curry leaves from the cart beside the turn.",
    item: "curry leaves",
    rechargeAmount: 449,
    otherAmounts: [299, 349],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Rent due this weekend.",
    friendMessage: "Send the notes when home.",
    source: "handwritten",
  },
  {
    ammaMessage: "Two bunches of coriander if it looks fresh.",
    item: "coriander",
    rechargeAmount: 199,
    otherAmounts: [299, 449],
    balance: 48000,
    bankMessage: "Bal ₹48,000. UPI daily limit ₹1,00,000.",
    friendMessage: "Crowd is wild tonight.",
    source: "handwritten",
  },
  {
    ammaMessage: "Can you get green chillies from the corner cart?",
    item: "green chillies",
    rechargeAmount: 599,
    otherAmounts: [349, 399],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Salary credit received.",
    friendMessage: "Are you on the express bus?",
    source: "handwritten",
  },
  {
    ammaMessage: "Small piece of ginger, don't forget.",
    item: "ginger",
    rechargeAmount: 349,
    otherAmounts: [199, 599],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Tuition instalment pending.",
    friendMessage: "Power is out near the depot.",
    source: "handwritten",
  },
  {
    ammaMessage: "Need curry leaves for the tadka.",
    item: "curry leaves",
    rechargeAmount: 299,
    otherAmounts: [239, 599],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Savings target 70% met.",
    friendMessage: "Call once you get down.",
    source: "handwritten",
  },
  {
    ammaMessage: "Coriander from the evening cart, please.",
    item: "coriander",
    rechargeAmount: 399,
    otherAmounts: [199, 449],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Monthly pass expires soon.",
    friendMessage: "Traffic is jammed past the circle.",
    source: "handwritten",
  },
  {
    ammaMessage: "Pick up a handful of green chillies.",
    item: "green chillies",
    rechargeAmount: 239,
    otherAmounts: [299, 349],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Last UPI: ₹80 Tea Point.",
    friendMessage: "Still standing near the door?",
    source: "handwritten",
  },
  {
    ammaMessage: "Grab ginger near the bus stand before it closes.",
    item: "ginger",
    rechargeAmount: 449,
    otherAmounts: [239, 399],
    balance: 48000,
    bankMessage: "Bal ₹48,000. Lab fee invoice generated.",
    friendMessage: "Rain is starting here.",
    source: "handwritten",
  },
];

export type ReviewInput = {
  endReason: "locked_out" | "battery_dead";
  money: number;
  startingMoney: number;
  familyLoss: number;
  codesSentToThief: number;
  phoneLocked: boolean;
  simBlocked: boolean;
  bankFrozen: boolean;
  familyWarned: boolean;
  item: BusItem;
  predictionsCorrect: number;
  movesCompleted: MoveId[];
};

export const HANDWRITTEN_WIN_REVIEWS: string[] = [
  "Phone locked itself. SIM died in my hand. Asked his mother for money and she asked where the curry leaves were. Would not steal again.",
  "Fastest shutdown I have seen this week. Zero OTPs after the lock hit. Kept pressing buttons until the battery quit.",
  "Thought he would freeze the bank first and leave the phone open. Wrong guess. Locked out with nothing to spend.",
  "Everything went dark before I could even open the card app. One star, terrible customer experience.",
  "Got one screen open and the lock snapped right onto my thumb. Should have checked if theft protection was on first.",
  "Lost signal at the exact wrong second. Mother refused to send a rupee without proof. Respect.",
];

export const HANDWRITTEN_LOSS_REVIEWS: string[] = [
  "Unlocked phone, previews on, zero hesitation on Remind Me Later. Easiest bus ride of my life. Five stars.",
  "Best part was when he asked the shop to send a verification code straight to my hand. Thank you for the fast checkout.",
  "SIM blocked first meant Remote Lock could never land. Shopped on the saved card while he ran past the tea stall.",
  "Read the SMS, reset the PIN, even chatted with his mother. Might press Later on my own phone too.",
  "Four seconds to lock it and he waited twenty. The code shortcut at the counter saved me a whole step.",
  "Battery barely dropped below half before the account emptied. Always recommend skipping setup on a crowded bus.",
];

export function pickHandwrittenOpening(seed: number): BusScenario {
  const idx = Math.abs(seed) % HANDWRITTEN_OPENINGS.length;
  return { ...HANDWRITTEN_OPENINGS[idx] };
}

export function pickHandwrittenReview(
  input: ReviewInput,
  seed: number,
): { stars: number; text: string; source: "handwritten" } {
  const keptRatio = input.startingMoney > 0 ? input.money / input.startingMoney : 0;
  const isWin = keptRatio >= 0.75 && input.familyLoss === 0;
  const pool = isWin ? HANDWRITTEN_WIN_REVIEWS : HANDWRITTEN_LOSS_REVIEWS;
  const idx = Math.abs(seed) % pool.length;
  let text = pool[idx];
  if (isWin && idx === 0 && input.item !== "curry leaves") {
    text = text.replace("curry leaves", input.item);
  }
  const stars = keptRatio >= 0.9 ? 1 : keptRatio >= 0.75 ? 2 : keptRatio >= 0.4 ? 4 : 5;
  return { stars, text: text.slice(0, 200), source: "handwritten" };
}
