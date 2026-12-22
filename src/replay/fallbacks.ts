import type { BusItem, BusScenario, MoveId, Run } from "../rules/types";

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
  timesLocked: number;
  pinGuessed: boolean;
  /** Who controls each account at the end, which a history of moves can't tell. */
  email: Run["email"];
  chat: Run["chat"];
  simBlocked: boolean;
  bankFrozen: boolean;
  familyWarned: boolean;
  item: BusItem;
  predictionsCorrect: number;
  movesCompleted: MoveId[];
};

export function pickHandwrittenOpening(seed: number): BusScenario {
  const idx = Math.abs(seed) % HANDWRITTEN_OPENINGS.length;
  return { ...HANDWRITTEN_OPENINGS[idx] };
}

export function pickHandwrittenReview(
  input: ReviewInput,
  seed: number,
): { stars: number; text: string; source: "handwritten" } {
  const stolen = input.startingMoney - input.money + input.familyLoss;
  const good = stolen >= 20000;
  // Every line is tied to something that really happened, so the review never contradicts the receipt.
  const lines: Array<[boolean, string]> = [
    [input.timesLocked > 0 && !input.pinGuessed, "The phone locked itself in my hand."],
    [input.pinGuessed, "It locked itself, so I had to guess the PIN. Birthday, obviously."],
    [input.timesLocked === 0 && good, "Left unlocked, as if they were expecting me."],
    [input.simBlocked && !good, "Then the SIM died."],
    [input.bankFrozen && !good, "The bank froze before I finished typing."],
    [input.familyLoss > 0, `His mother sent ₹${input.familyLoss.toLocaleString("en-IN")} and told me to eat properly.`],
    [input.familyWarned && input.movesCompleted.includes("take_chat"), `Asked his mother for money. She asked where the ${input.item} were.`],
    [input.codesSentToThief > 0, `The owner even sent me the security code${input.codesSentToThief > 1 ? "s" : ""}. Lovely service.`],
    [good && input.bankFrozen, "They froze the account eventually, which felt petty."],
  ];
  const kept = [input.email === "his" ? "the email" : "", input.chat === "his" ? "the chat app" : ""].filter(Boolean).join(" and ");
  const dry = kept ? `No money at all, though I did keep ${kept}.` : input.movesCompleted.includes("read_messages") ? "No money. I read some very dull messages." : "Came away with nothing.";
  const opening = stolen === 0 ? dry : good ? `₹${stolen.toLocaleString("en-IN")} in one evening.` : `₹${stolen.toLocaleString("en-IN")} for all that running about.`;
  const closing = stolen === 0 ? "Would not steal again." : good ? "Would steal again." : "I expected more from this area.";
  const said = lines.filter(([true_]) => true_).map(([, text]) => text);
  const first = said.length > 2 ? Math.abs(seed) % (said.length - 1) : 0;
  const text = [opening, ...said.slice(first, first + 2), closing].join(" ");
  const stars = stolen < 8001 ? 1 : stolen < 20000 ? 2 : stolen < 36000 ? 4 : 5;
  return { stars, text: text.slice(0, 220), source: "handwritten" };
}
