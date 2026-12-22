/** The story always starts at 8:45 PM on a bus, whatever time it is where you're playing. */
const START_MINUTES = 20 * 60 + 45;
const BUS_RATE = 6;
const CITY_RATE = 5;
const BUS_SECONDS = 22;

function format(minutes: number): string {
  const whole = Math.floor(minutes);
  const h = Math.floor(whole / 60) % 24;
  return `${((h + 11) % 12) + 1}:${String(whole % 60).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

export function busTime(secondsOnBus: number): string {
  return format(START_MINUTES + (secondsOnBus * BUS_RATE) / 60);
}

export function streetTime(secondsRunning: number): string {
  return format(START_MINUTES + (BUS_SECONDS * BUS_RATE + secondsRunning * CITY_RATE) / 60);
}
