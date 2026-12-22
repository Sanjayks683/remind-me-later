import { describe, expect, it } from "vitest";
import { buildCityMap, getTile } from "../src/city/map";
import { createPlayer, stepPlayer, PLAYER_RADIUS } from "../src/city/movement";
import { findPath } from "../src/city/pathing";
import { createProps, stepProps } from "../src/city/physics";
import { createAlleyDog, createVehicles, stepTrafficAndDog } from "../src/city/traffic";
import { pickRushEvent } from "../src/rules/places";
import type { ModeId } from "../src/rules/types";

const cases: Array<[ModeId, number]> = [["seven_nights", 1], ["he_remembers", 1]];
for (let seed = 1; seed <= 120; seed += 1) cases.push(["rush_hour", seed]);

describe("city", () => {
  it("lets the player reach every door in every layout", () => {
    for (const [mode, seed] of cases) {
      const map = buildCityMap(mode, seed, pickRushEvent(mode, seed));
      const stop = map.places.find((p) => p.id === "bus_stop")!;
      for (const p of map.places) {
        if (p.id === "bus_stop") continue;
        const path = findPath(map, { x: stop.doorX + 0.5, y: stop.doorY + 0.5 }, { x: p.doorX + 0.5, y: p.doorY + 0.5 });
        expect(path.length, `${mode} ${seed} ${p.id}`).toBeGreaterThan(0);
      }
    }
  });

  it("never puts a building on a road that carries traffic", () => {
    for (const [mode, seed] of cases) {
      const map = buildCityMap(mode, seed, pickRushEvent(mode, seed));
      for (let y = 0; y < map.rows; y += 1) {
        for (const x of [20, 21, 38, 39]) expect(getTile(map, x, y), `${mode} ${seed} ${x},${y}`).toBe("road");
      }
    }
  });

  it("keeps the player out of walls while sprinting in any direction", () => {
    const map = buildCityMap("seven_nights", 1, "none");
    const player = createPlayer(15.5, 16.5);
    for (let i = 0; i < 6000; i += 1) {
      const a = Math.floor(i / 70) * 2.399;
      stepPlayer(player, map, { dx: Math.cos(a), dy: Math.sin(a), sprint: true }, 0.05);
      const cx = Math.floor(player.x);
      const cy = Math.floor(player.y);
      expect(getTile(map, cx, cy)).not.toBe("building");
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (getTile(map, cx + ox, cy + oy) !== "building") continue;
        const gap = ox > 0 ? cx + 1 - player.x : ox < 0 ? player.x - cx : oy > 0 ? cy + 1 - player.y : player.y - cy;
        expect(gap).toBeGreaterThan(PLAYER_RADIUS - 0.02);
      }
    }
  });

  it("settles knocked-over props and keeps vehicles from overlapping", () => {
    const map = buildCityMap("rush_hour", 7, "none");
    const vehicles = createVehicles(map, 7, true);
    const props = createProps(map, 7);
    const player = createPlayer(30, 13);
    const dog = createAlleyDog();
    for (let i = 0; i < 4000; i += 1) {
      stepPlayer(player, map, { dx: Math.sin(i / 90), dy: Math.cos(i / 130), sprint: false }, 0.033);
      stepTrafficAndDog(vehicles, dog, player, props, map, i * 0.033, 0.033);
      stepProps(props, map, 0.033);
    }
    for (const a of vehicles) {
      for (const b of vehicles) {
        if (a.id >= b.id || a.axis !== b.axis) continue;
        const lane = a.axis === "h" ? a.y - b.y : a.x - b.x;
        const along = Math.abs(a.axis === "h" ? a.x - b.x : a.y - b.y);
        if (Math.abs(lane) < 0.1) expect(along).toBeGreaterThan((a.length + b.length) / 2 - 0.2);
      }
    }
    for (const p of props) {
      expect(Number.isFinite(p.x + p.y + p.tilt)).toBe(true);
      expect(getTile(map, Math.floor(p.x), Math.floor(p.y))).not.toBe("building");
    }
  });
});
