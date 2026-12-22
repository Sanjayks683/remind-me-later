import { mulberry32 } from "./rng";
import type { ActionablePlaceId, ModeId, PlaceId, RushEvent } from "./types";

export const GRID_COLS = 48;
export const GRID_ROWS = 32;

export type PlaceDef = {
  id: PlaceId;
  name: string;
  signLabel: string;
  shortLabel: string;
  role: string;
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  doorX: number;
  doorY: number;
  actionKind: "hold" | "queue" | "carry" | "none";
  holdSeconds: number;
  supportsCodeTrap: boolean;
};

export const BASE_PLACES: PlaceDef[] = [
  {
    id: "bus_stop",
    name: "Bus Stop",
    signLabel: "BUS STOP",
    shortLabel: "Start",
    role: "Where you hit the street",
    tileX: 14,
    tileY: 14,
    width: 4,
    height: 2,
    doorX: 15,
    doorY: 16,
    actionKind: "none",
    holdSeconds: 0,
    supportsCodeTrap: false,
  },
  {
    id: "tea_stall",
    name: "Tea stall",
    signLabel: "TEA",
    shortLabel: "Lock",
    role: "Lock your phone",
    tileX: 8,
    tileY: 5,
    width: 4,
    height: 3,
    doorX: 10,
    doorY: 8,
    actionKind: "hold",
    holdSeconds: 3,
    supportsCodeTrap: false,
  },
  {
    id: "sim_shop",
    name: "SIM shop",
    signLabel: "SIM CARD",
    shortLabel: "SIM",
    role: "Block your SIM",
    tileX: 22,
    tileY: 3,
    width: 5,
    height: 3,
    doorX: 24,
    doorY: 6,
    actionKind: "queue",
    holdSeconds: 5,
    supportsCodeTrap: true,
  },
  {
    id: "bank",
    name: "Bank",
    signLabel: "BANK",
    shortLabel: "Bank",
    role: "Freeze the account",
    tileX: 40,
    tileY: 7,
    width: 5,
    height: 3,
    doorX: 42,
    doorY: 10,
    actionKind: "hold",
    holdSeconds: 6,
    supportsCodeTrap: true,
  },
  {
    id: "cyber_cafe",
    name: "Internet café",
    signLabel: "INTERNET",
    shortLabel: "Email",
    role: "Use backup codes",
    tileX: 28,
    tileY: 17,
    width: 4,
    height: 3,
    doorX: 30,
    doorY: 20,
    actionKind: "hold",
    holdSeconds: 5,
    supportsCodeTrap: true,
  },
  {
    id: "home",
    name: "Home",
    signLabel: "14B",
    shortLabel: "Family",
    role: "Warn Amma",
    tileX: 6,
    tileY: 23,
    width: 4,
    height: 3,
    doorX: 8,
    doorY: 26,
    actionKind: "carry",
    holdSeconds: 3,
    supportsCodeTrap: false,
  },
  {
    id: "veg_cart",
    name: "Vegetable cart",
    signLabel: "",
    shortLabel: "Proof",
    role: "Pick up proof",
    tileX: 17,
    tileY: 20,
    width: 3,
    height: 2,
    doorX: 18,
    doorY: 22,
    actionKind: "carry",
    holdSeconds: 1,
    supportsCodeTrap: false,
  },
  {
    id: "helpline",
    name: "1930 booth",
    signLabel: "1930",
    shortLabel: "1930",
    role: "Hold last payment",
    tileX: 34,
    tileY: 23,
    width: 4,
    height: 3,
    doorX: 36,
    doorY: 26,
    actionKind: "hold",
    holdSeconds: 3,
    supportsCodeTrap: false,
  },
];

export const PLACE_MAP: Record<PlaceId, PlaceDef> = Object.fromEntries(
  BASE_PLACES.map((place) => [place.id, place]),
) as Record<PlaceId, PlaceDef>;

export function getPlacesForMode(mode: ModeId, seed: number): PlaceDef[] {
  if (mode !== "rush_hour") {
    return BASE_PLACES.map((p) => ({ ...p }));
  }

  const rng = mulberry32(seed ^ 0x9e3779b9);
  const swappable: ActionablePlaceId[] = [
    "tea_stall",
    "sim_shop",
    "bank",
    "cyber_cafe",
    "home",
    "helpline",
  ];
  const slots = swappable.map((id) => {
    const p = PLACE_MAP[id];
    return {
      tileX: p.tileX,
      tileY: p.tileY,
      doorX: p.doorX,
      doorY: p.doorY,
    };
  });

  // Deterministic Fisher-Yates shuffle of building slots for Rush Hour.
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = slots[i];
    slots[i] = slots[j];
    slots[j] = tmp;
  }

  const slotById = new Map<PlaceId, { tileX: number; tileY: number; doorX: number; doorY: number }>();
  swappable.forEach((id, idx) => {
    slotById.set(id, slots[idx]);
  });

  return BASE_PLACES.map((p) => {
    const slot = slotById.get(p.id);
    if (!slot) return { ...p };
    // The cart keeps its spot, and a wide shop moves left rather than sit on the road at x=38.
    const overhang = slot.tileX < 38 ? Math.max(0, slot.tileX + p.width - 38) : 0;
    return {
      ...p,
      tileX: slot.tileX - overhang,
      tileY: slot.tileY,
      doorX: slot.doorX,
      doorY: slot.doorY,
    };
  });
}

export function pickRushEvent(mode: ModeId, seed: number): RushEvent {
  if (mode !== "rush_hour") return "none";
  const rng = mulberry32(seed ^ 0x51f0b3c1);
  const events: RushEvent[] = ["power_cut", "sim_lunch", "wedding_block"];
  return events[Math.floor(rng() * events.length)];
}

export function distanceBetweenPlaces(
  a: PlaceId,
  b: PlaceId,
  places: PlaceDef[] = BASE_PLACES,
): number {
  const pa = places.find((p) => p.id === a) ?? PLACE_MAP[a];
  const pb = places.find((p) => p.id === b) ?? PLACE_MAP[b];
  return Math.hypot(pb.doorX - pa.doorX, pb.doorY - pa.doorY);
}

export function getPlaceById(id: PlaceId, places: PlaceDef[] = BASE_PLACES): PlaceDef {
  return places.find((p) => p.id === id) ?? PLACE_MAP[id];
}
