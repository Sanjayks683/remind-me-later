import { codesReadable } from "./moves";
import { MAX_REMOTE_LOCKS, HELPLINE_WINDOW_SECONDS, type ActionablePlaceId, type MoveId, type Run, type Setup, type TransferRecord } from "./types";

/** The latest payment the 1930 booth could still accept a report for. The limit itself counts. */
export function recoverablePayment(run: Run): TransferRecord | null {
  for (let i = run.transfers.length - 1; i >= 0; i -= 1) {
    const t = run.transfers[i];
    const age = run.time - t.time;
    if (!t.held && age >= 0 && age <= HELPLINE_WINDOW_SECONDS + 1e-6) return t;
  }
  return null;
}

/** The payment the player is reporting right now. It stays theirs to finish after the window closes. */
export function paymentBeingReported(run: Run): TransferRecord | null {
  const id = run.hold?.paymentId;
  return id == null ? null : run.transfers.find((t) => t.id === id && !t.held) ?? null;
}

/** The one countdown for reporting a payment. Every clock on screen reads this. */
export function secondsToReport(run: Run): number {
  const payment = recoverablePayment(run);
  return payment ? Math.max(0, Math.ceil(HELPLINE_WINDOW_SECONDS - (run.time - payment.time) - 1e-6)) : 0;
}

export function shopShut(run: Run): number {
  if (run.time < run.simWrongCooldownUntil) return run.simWrongCooldownUntil - run.time;
  const lunch = run.simLunchWindow;
  return lunch && run.time >= lunch[0] && run.time <= lunch[1] ? lunch[1] - run.time : 0;
}

/** Remote Lock needs protection switched on, your own SIM in the phone, and a lock left to use. */
export function canLock(run: Run, setup: Setup): boolean {
  return setup.theftProtection && !run.phoneLocked && !run.lockWaiting && run.sim === "working" && run.locksUsed < MAX_REMOTE_LOCKS;
}

/** Whether a stop still has a job for the player. The map, the prompts and the thief's guesses all use this. */
export function hasJob(id: ActionablePlaceId, run: Run, setup: Setup): boolean {
  const tried = run.visitedPlaces.includes(id);
  switch (id) {
    case "tea_stall":
      // Until they've tried, the player can't know protection was off.
      return canLock(run, setup) || (!tried && !setup.theftProtection && !run.phoneLocked && run.sim === "working");
    case "sim_shop":
      return run.sim !== "blocked";
    case "bank":
      return !run.bankFrozen;
    case "cyber_cafe":
      return run.email !== "safe" && (setup.paperCodes || !tried);
    case "home":
      return !run.familyWarned;
    case "veg_cart":
      return run.chat === "his" && !run.hasItem && !run.familyWarned;
    case "helpline":
      return recoverablePayment(run) !== null || paymentBeingReported(run) !== null;
  }
}

export function openJobs(run: Run, setup: Setup): ActionablePlaceId[] {
  const all: ActionablePlaceId[] = ["tea_stall", "sim_shop", "bank", "cyber_cafe", "home", "veg_cart", "helpline"];
  return all.filter((id) => hasJob(id, run, setup));
}

export type CodeRoute = "delivered" | "locked" | "offline" | "blocked";

/** Where a code sent to your number really ends up. */
export function codeRoute(run: Run, setup: Setup): CodeRoute {
  if (run.sim === "blocked") return "blocked";
  if (!run.online) return "offline";
  return codesReadable(run, setup) ? "delivered" : "locked";
}

function nextJob(run: Run): string {
  if (!run.bankFrozen) return "freeze the bank";
  if (run.sim !== "blocked") return "block the SIM";
  if (!run.familyWarned) return "warn Amma";
  return "hold on until the battery dies";
}

/**
 * What to do about the thief's current move, given what is really possible at this moment.
 * secondsToBank is how long the player needs to reach the bank and finish there.
 */
export function adviceFor(move: MoveId, run: Run, setup: Setup, secondsToBank: number): string {
  switch (move) {
    case "read_messages":
      if (canLock(run, setup)) return "Lock the phone to stop it";
      return run.sim === "blocked" ? "It's no use to him now" : "Block the SIM so it's no use to him";
    case "take_email":
      if (setup.paperCodes) return "Use your backup codes at the café";
      if (canLock(run, setup)) return "Lock the phone to stop it";
      return `You can't stop this one, so ${nextJob(run)}`;
    case "take_chat":
      return "Block the SIM, or warn Amma first";
    case "ask_family":
      return run.chat === "his" && !run.hasItem ? `Get the ${run.item}, then warn Amma` : "Warn Amma to stop it";
    case "reset_upi":
      return "Block the SIM to stop it";
    case "send_money":
    case "shop_card":
      return secondsToBank <= run.activeMoveRemaining ? "Freeze the bank to stop it" : "Too late for this one. Freeze the bank to stop the next";
    case "go_dark":
      return "He gets no codes while he's offline";
    case "come_online":
      return run.lockWaiting ? "Your lock will land when he does" : `Use the time: ${nextJob(run)}`;
    case "move_sim":
      return "Block the SIM to stop it";
    case "guess_pin":
      return `Use the time: ${nextJob(run)}`;
  }
}
