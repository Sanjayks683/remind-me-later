import {
  MAX_REMOTE_LOCKS,
  THIEF_PACE,
  isGoDarkEnabled,
  isMoveSimEnabled,
  type MoveId,
  type Run,
  type Setup,
} from "./types";

export const MOVE_BASE_SECONDS: Record<MoveId, number> = {
  read_messages: 4,
  take_email: 10,
  take_chat: 8,
  ask_family: 6,
  reset_upi: 12,
  send_money: 5,
  shop_card: 6,
  go_dark: 2,
  come_online: 2,
  move_sim: 3,
  guess_pin: 17,
};

export const FAMILY_ASK_AMOUNT = 6000;
export const SEND_MONEY_AMOUNT = 12000;
export const SHOP_CARD_AMOUNT = 8000;
export const MAX_FAMILY_ASKS = 3;

export function codesReadable(run: Run, setup: Setup): boolean {
  if (run.sim === "blocked") return false;
  if (!run.online) return false;
  return !run.phoneLocked || !setup.theftProtection || run.sim === "moved";
}

/** A lock only buys time: he keeps trying the PIN while opening the phone would still get him something. */
function worthUnlocking(run: Run): boolean {
  if (!run.bankFrozen && run.money > 0) return true;
  if (run.email === "yours") return true;
  return run.sim !== "blocked" && run.online && run.chat === "yours" && !run.familyWarned;
}

export function getLegalMoves(run: Run, setup: Setup): MoveId[] {
  const readable = codesReadable(run, setup);
  const moves: MoveId[] = [];

  if (!run.messagesRead && (!run.phoneLocked || !setup.theftProtection)) {
    moves.push("read_messages");
  }

  // Everything that reaches a bank, an inbox or Amma needs a connection.
  if (run.online && run.email === "yours" && (!run.phoneLocked || readable)) {
    moves.push("take_email");
  }

  if (run.chat === "yours" && readable && !run.familyWarned) {
    moves.push("take_chat");
  }

  if (run.online && run.chat === "his" && !run.familyWarned && run.familyAsks < MAX_FAMILY_ASKS) {
    moves.push("ask_family");
  }

  if (
    run.upi === "yours" &&
    readable &&
    run.messagesRead &&
    (!run.phoneLocked || run.sim === "moved")
  ) {
    moves.push("reset_upi");
  }

  if (run.online && run.upi === "his" && !run.bankFrozen && run.money > 0) {
    moves.push("send_money");
  }

  if (run.online && (!run.phoneLocked || run.email === "his") && !run.bankFrozen && run.money > 0) {
    moves.push("shop_card");
  }

  if (!run.phoneLocked && run.online && !run.darkUsed && isGoDarkEnabled(run.mode, run.night)) {
    moves.push("go_dark");
  }

  if (!run.online) {
    moves.push("come_online");
  }

  if (
    run.phoneLocked &&
    run.sim === "working" &&
    !setup.simPin &&
    isMoveSimEnabled(run.mode, run.night)
  ) {
    moves.push("move_sim");
  }

  if (run.phoneLocked && worthUnlocking(run)) {
    moves.push("guess_pin");
  }

  return moves;
}

export function getMoveDuration(move: MoveId, run: Run): number {
  // With your SIM in his own phone he gets your reset codes, so the PIN falls much faster.
  const base = move === "guess_pin" && run.sim === "moved" ? 4 : MOVE_BASE_SECONDS[move];
  const emailFactor = run.email === "his" && move !== "go_dark" && move !== "come_online" && move !== "guess_pin" ? 0.8 : 1.0;
  const speed = run.thiefSpeed > 0 ? run.thiefSpeed : 1.0;
  return (base * emailFactor) / (speed * THIEF_PACE);
}

export function canContinueMove(move: MoveId, run: Run, setup: Setup): boolean {
  if (move === "come_online") return !run.online;
  if (move === "go_dark") return !run.phoneLocked && run.online && !run.darkUsed;
  return getLegalMoves(run, setup).includes(move);
}

export function applyMove(run: Run, setup: Setup, move: MoveId): void {
  run.lastPaymentFailed = false;

  switch (move) {
    case "read_messages":
      run.messagesRead = true;
      run.log.push({
        time: run.time,
        kind: "thief_move_done",
        move,
        detail: "He read your SMS history.",
      });
      break;
    case "take_email":
      if (run.email === "yours") {
        run.email = "his";
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          detail: "He took your email. Every next move is 20% faster.",
        });
      }
      break;
    case "take_chat":
      run.chat = "his";
      run.log.push({
        time: run.time,
        kind: "thief_move_done",
        move,
        detail: "He took your chat app and can message family as you.",
      });
      break;
    case "ask_family":
      if (!run.familyWarned && run.familyAsks < MAX_FAMILY_ASKS) {
        run.familyAsks += 1;
        run.familyLoss += FAMILY_ASK_AMOUNT;
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          amount: FAMILY_ASK_AMOUNT,
          detail: `He asked Amma for ₹${FAMILY_ASK_AMOUNT.toLocaleString("en-IN")}.`,
        });
      }
      break;
    case "reset_upi":
      if (codesReadable(run, setup) && run.messagesRead) {
        run.upi = "his";
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          detail: "He reset your payment PIN. Your money can move now.",
        });
      }
      break;
    case "send_money": {
      if (run.bankFrozen || run.money <= 0) {
        run.lastPaymentFailed = true;
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          amount: 0,
          detail: "Transfer failed: bank account frozen.",
        });
      } else {
        const loss = Math.min(SEND_MONEY_AMOUNT, run.money);
        run.money = Math.max(0, run.money - loss);
        run.transfers.push({
          id: run.transfers.length + 1,
          time: run.time,
          amount: loss,
          move: "send_money",
          held: false,
        });
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          amount: loss,
          detail: `Sent ₹${loss.toLocaleString("en-IN")} via UPI.`,
        });
      }
      break;
    }
    case "shop_card": {
      if (run.bankFrozen || run.money <= 0) {
        run.lastPaymentFailed = true;
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          amount: 0,
          detail: "Card payment failed: bank account frozen.",
        });
      } else {
        const loss = Math.min(SHOP_CARD_AMOUNT, run.money);
        run.money = Math.max(0, run.money - loss);
        run.transfers.push({
          id: run.transfers.length + 1,
          time: run.time,
          amount: loss,
          move: "shop_card",
          held: false,
        });
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          amount: loss,
          detail: `Spent ₹${loss.toLocaleString("en-IN")} on a saved card.`,
        });
      }
      break;
    }
    case "go_dark":
      run.online = false;
      run.darkUsed = true;
      run.log.push({
        time: run.time,
        kind: "thief_move_done",
        move,
        detail: "He went dark to dodge remote lock.",
      });
      break;
    case "come_online":
      run.online = true;
      if (run.lockWaiting) {
        run.lockWaiting = false;
        if (setup.theftProtection && run.sim === "working") {
          run.phoneLocked = true;
          run.locksUsed += 1;
          run.log.push({
            time: run.time,
            kind: "thief_move_done",
            move,
            detail: "Back online — your waiting lock snapped shut.",
          });
          break;
        }
      }
      run.log.push({
        time: run.time,
        kind: "thief_move_done",
        move,
        detail: "He brought the phone back online.",
      });
      break;
    case "guess_pin":
      run.phoneLocked = false;
      run.log.push({
        time: run.time,
        kind: "thief_move_done",
        move,
        detail: run.locksUsed < MAX_REMOTE_LOCKS ? "He guessed your PIN. The phone is open again." : "He guessed your PIN, and you've used both locks.",
      });
      break;
    case "move_sim":
      if (run.phoneLocked && run.sim === "working" && !setup.simPin) {
        run.sim = "moved";
        run.log.push({
          time: run.time,
          kind: "thief_move_done",
          move,
          detail: "He moved your SIM into another phone.",
        });
      }
      break;
  }

  // Every completed move consumes a small burst of battery.
  run.battery = Math.max(0, run.battery - 0.4);
}
