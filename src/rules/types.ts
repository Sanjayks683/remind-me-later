export type ModeId = "seven_nights" | "he_remembers" | "rush_hour";

export const SEVEN_NIGHT_SPEEDS = [1.0, 1.15, 1.4, 1.7, 2.05, 2.45, 2.9] as const;

export function getNightSpeed(night: number): number {
  const idx = Math.max(0, Math.min(SEVEN_NIGHT_SPEEDS.length - 1, Math.floor(night) - 1));
  return SEVEN_NIGHT_SPEEDS[idx];
}

export function getModeSpeed(mode: ModeId, night: number, streak = 0): number {
  if (mode === "seven_nights") return getNightSpeed(night);
  if (mode === "he_remembers") return Number((1.0 + Math.min(8, Math.max(0, streak)) * 0.15).toFixed(2));
  return 1.25;
}

export function isEyeEnabled(mode: ModeId, night: number): boolean {
  return mode !== "seven_nights" || night >= 2;
}

export function isGoDarkEnabled(mode: ModeId, night: number): boolean {
  return mode !== "seven_nights" || night >= 3;
}

export function isMoveSimEnabled(mode: ModeId, night: number): boolean {
  return mode !== "seven_nights" || night >= 4;
}

export type PlaceId =
  | "bus_stop"
  | "tea_stall"
  | "sim_shop"
  | "bank"
  | "cyber_cafe"
  | "home"
  | "veg_cart"
  | "helpline";

export type ActionablePlaceId = Exclude<PlaceId, "bus_stop">;

export type MoveId =
  | "read_messages"
  | "take_email"
  | "take_chat"
  | "ask_family"
  | "reset_upi"
  | "send_money"
  | "shop_card"
  | "go_dark"
  | "come_online"
  | "move_sim"
  | "guess_pin";

export type SettingKey = "theftProtection" | "simPin" | "paperCodes";

export type Setup = {
  theftProtection: boolean;
  simPin: boolean;
  paperCodes: boolean;
};

/** What really happened to a prompt on the bus. Only "later" is a choice the player made. */
export type PromptStatus = "later" | "enabled" | "unanswered" | "not_asked";

export type PromptDecision = {
  setting: SettingKey;
  status: PromptStatus;
  at: string;
};

/** Every action with its time, so a run can be replayed exactly as it was played. */
export type PlayerAction = {
  /** When the player began holding, and when the action completed. */
  startedAt: number;
  time: number;
  kind: "use" | "code";
  place: ActionablePlaceId;
  rightCounter?: boolean;
};

export type BusItem = "curry leaves" | "coriander" | "green chillies" | "ginger";

export type BusScenario = {
  ammaMessage: string;
  item: BusItem;
  rechargeAmount: number;
  otherAmounts: [number, number];
  balance: number;
  bankMessage: string;
  friendMessage: string;
  source: "gemini" | "handwritten";
};

export type RushEvent = "power_cut" | "sim_lunch" | "wedding_block" | "none";

export type GameEventKind =
  | "thief_move_started"
  | "thief_move_done"
  | "player_lock"
  | "player_lock_waiting"
  | "player_lock_failed"
  | "player_sim_blocked"
  | "player_sim_wrong_queue"
  | "player_bank_frozen"
  | "player_email_safe"
  | "player_email_failed"
  | "player_item_picked"
  | "player_family_warned"
  | "player_family_refused"
  | "player_helpline_hold"
  | "player_helpline_miss"
  | "player_code_trap"
  | "thief_prediction_hit"
  | "thief_prediction_miss"
  | "run_ended";

export type GameEvent = {
  time: number;
  kind: GameEventKind;
  move?: MoveId;
  place?: PlaceId;
  amount?: number;
  detail: string;
};

export type TransferRecord = {
  id: number;
  time: number;
  amount: number;
  move: "send_money" | "shop_card";
  held: boolean;
};

/**
 * An action the player is holding down. It remembers what was true when it began, so nothing that
 * changes meanwhile can swap the payment being reported or the guess being tested.
 */
export type Hold = {
  place: ActionablePlaceId;
  startedAt: number;
  /** The thief's decision whose guess was showing, or 0 if none was. */
  decisionId: number;
  /** The payment being reported at the 1930 booth. */
  paymentId: number | null;
};

export type ThiefDecision = {
  nextMove: MoveId | null;
  moveProbabilities: Partial<Record<MoveId, number>>;
  ownerNext: ActionablePlaceId | null;
  ownerProbabilities: Partial<Record<ActionablePlaceId, number>>;
  confidence: number;
  source: "gemini" | "local";
  latencyMs: number;
  fallbackReason?: string;
};

export type Run = {
  seed: number;
  mode: ModeId;
  night: number;
  thiefSpeed: number;
  rushEvent: RushEvent;
  time: number;
  battery: number;
  online: boolean;
  phoneLocked: boolean;
  lockWaiting: boolean;
  locksUsed: number;
  sim: "working" | "moved" | "blocked";
  email: "yours" | "his" | "safe";
  chat: "yours" | "his";
  upi: "yours" | "his";
  messagesRead: boolean;
  darkUsed: boolean;
  familyAsks: number;
  bankFrozen: boolean;
  familyWarned: boolean;
  hasItem: boolean;
  money: number;
  startingMoney: number;
  familyLoss: number;
  codesSentToThief: number;
  predictionsCorrect: number;
  predictionsWrong: number;
  lastPaymentFailed: boolean;
  transfers: TransferRecord[];
  simCounters: [number, number, number];
  simRechargeIndex: number;
  simWrongCooldownUntil: number;
  rechargeAmount: number;
  item: BusItem;
  thiefPhase: "idle" | "telegraph" | "acting";
  telegraphRemaining: number;
  activeMove: MoveId | null;
  activeMoveRemaining: number;
  activeMoveTotal: number;
  moveProbabilities: Partial<Record<MoveId, number>>;
  ownerPrediction: ActionablePlaceId | null;
  ownerProbabilities: Partial<Record<ActionablePlaceId, number>>;
  visitedPlaces: ActionablePlaceId[];
  routeTaken: ActionablePlaceId[];
  actions: PlayerAction[];
  hold: Hold | null;
  /** Goes up by one each time he makes up his mind, so a guess belongs to exactly one attack. */
  decisionId: number;
  activePredictionResolved: boolean;
  ended: boolean;
  endReason: "locked_out" | "battery_dead" | null;
  log: GameEvent[];
  prompts: Partial<Record<SettingKey, PromptDecision>>;
  simLunchWindow: [number, number] | null;
};

export type DecisionRequestPayload = {
  mode: ModeId;
  night: number;
  thiefSpeed: number;
  battery: number;
  online: boolean;
  phoneLocked: boolean;
  sim: "working" | "moved" | "blocked";
  email: "yours" | "his" | "safe";
  chat: "yours" | "his";
  upi: "yours" | "his";
  messagesRead: boolean;
  codesReadable: boolean;
  bankFrozen: boolean;
  familyWarned: boolean;
  familyAsks: number;
  money: number;
  lastPaymentFailed: boolean;
  legalMoves: MoveId[];
  unvisitedPlaces: ActionablePlaceId[];
  pastRoutes: ActionablePlaceId[][];
  stopsTonight?: ActionablePlaceId[];
};

export const STARTING_BALANCE = 48000;
export const STARTING_BATTERY = 24;
export const PLAYER_SPEED_TILES = 4.5;
export const MAX_RUN_SECONDS = 200;
export const TELEGRAPH_SECONDS = 3.0;
/** Below 1 the thief works more slowly, which gives a first-time player room to read and run. */
export const THIEF_PACE = 0.72;
export const HELPLINE_WINDOW_SECONDS = 20;
export const CODE_TRAP_SPEEDUP_SECONDS = 4;
/** Google lets an owner lock a phone remotely twice in 24 hours. */
export const MAX_REMOTE_LOCKS = 2;
export const STARTING_MONEY_WIN_THRESHOLD = 36000;

export const ALL_MOVES: MoveId[] = [
  "read_messages",
  "take_email",
  "take_chat",
  "ask_family",
  "reset_upi",
  "send_money",
  "shop_card",
  "go_dark",
  "come_online",
  "move_sim",
  "guess_pin",
];

export const ACTIONABLE_PLACES: ActionablePlaceId[] = [
  "tea_stall",
  "sim_shop",
  "bank",
  "cyber_cafe",
  "home",
  "veg_cart",
  "helpline",
];

export const MOVE_LABELS: Record<MoveId, string> = {
  read_messages: "Read messages",
  take_email: "Take email",
  take_chat: "Take chat",
  ask_family: "Message Amma",
  reset_upi: "Reset UPI PIN",
  send_money: "Send money",
  shop_card: "Shop on card",
  go_dark: "Go dark",
  come_online: "Back online",
  move_sim: "Move SIM",
  guess_pin: "Guess PIN",
};

export const MOVE_DESCRIPTIONS: Record<MoveId, string> = {
  read_messages: "Read SMS details needed to reset your UPI PIN.",
  take_email: "Slow, but makes every later move 20% faster.",
  take_chat: "Hijacks your chat so he can pretend to be you.",
  ask_family: "Asks your mother for 6,000 rupees as you.",
  reset_upi: "Unlocks UPI transfers using SMS codes and messages.",
  send_money: "Takes 12,000 rupees from the bank account now.",
  shop_card: "Spends 8,000 rupees on a saved card now.",
  go_dark: "Cuts data so remote lock waits, but gets no codes.",
  come_online: "Reconnects the phone to receive SMS codes again.",
  move_sim: "Moves your SIM to another phone to keep reading codes.",
  guess_pin: "Slow, but opens the locked phone again so everything else is possible.",
};

export const PLACE_DESCRIPTIONS: Record<ActionablePlaceId, string> = {
  tea_stall: "Could lock the phone.",
  sim_shop: "Could block your SIM and stop codes.",
  bank: "Could freeze the bank account.",
  cyber_cafe: "Could reclaim email with backup codes.",
  home: "Could warn family against scam requests.",
  veg_cart: "Could grab proof that convinces family.",
  helpline: "Could hold the most recent transfer.",
};
